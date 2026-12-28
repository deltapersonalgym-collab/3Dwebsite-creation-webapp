/**
 * Stopping a site (terms of use, 「利用の停止」). An operator does it in /ops or on the command line, and only an
 * operator can undo it: nothing that the customer does lifts a stop.
 *
 * A stopped site is closed to visitors: all its addresses answer 410 (publish/serve.ts), shared drafts do not open, and
 * nothing new of it goes online (`assertNotStopped`). Its people keep their work: they edit, export and delete as before.
 * They read the reason in a mail and on the screens.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { loadEntitlements } from '../billing/entitlements';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import {
  memberships,
  organizations,
  siteDomains,
  sitePublications,
  sites,
  users,
  type Site,
} from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { AppError } from '../errors';
import { requestJobCancel } from '../jobs/queue';
import { queueEmail } from '../mail';
import { memberMail } from '../mail/members';
import { hostOfAddress, subdomainOf } from '../publish/hosts';
import { recordAudit } from './audit';
import { holdOrg, lockSite } from './context';
import { sitePublicOrigin } from './domains';
import { ACTIVE, isUuid, SITE_STOPPED } from './publications';

/** An operator in /ops, or null for the command line, where nobody is logged in */
export interface StoppedBy {
  db: Database;
  user: { id: string } | null;
}

const Reason = z
  .string()
  .trim()
  .min(1, '停止する理由を書いてください（お客様に伝わります）')
  .max(1000, '理由は1000文字以内で書いてください');

const appUrl = (path: string) => `${getConfig().APP_BASE_URL.replace(/\/$/, '')}${path}`;

/** @param which an address of the site as somebody reported it, or its id */
async function findSite(tx: Tx, which: string): Promise<{ id: string; orgId: string } | null> {
  const columns = { id: sites.id, orgId: sites.orgId };
  if (isUuid(which)) {
    const [site] = await tx.select(columns).from(sites).where(eq(sites.id, which));
    return site ?? null;
  }
  const host = hostOfAddress(which);
  if (!host) return null;
  const subdomain = subdomainOf(host, getConfig().SITES_BASE_DOMAIN);
  const [site] = subdomain
    ? await tx.select(columns).from(sites).where(eq(sites.subdomain, subdomain))
    : await tx
        .select(columns)
        .from(siteDomains)
        .innerJoin(sites, eq(sites.id, siteDomains.siteId))
        // Anybody can type in the domain of somebody else. It belongs to the site once this has been verified
        .where(
          and(eq(siteDomains.hostname, host), inArray(siteDomains.status, ['verified', 'active'])),
        );
  return site ?? null;
}

/** The site with its organization, locked in the order of every other change (holdOrg) */
async function holdSite(tx: Tx, which: string) {
  const found = await findSite(tx, which);
  if (!found)
    throw new AppError(
      404,
      'not_found',
      `「${which}」のサイトが見つかりません。公開ページのアドレスを、そのまま貼り付けてください`,
    );
  await holdOrg(tx, found.orgId);
  const site = await lockSite(tx, found, found.id, { evenArchived: true });
  const [org] = await tx
    .select({ name: organizations.name, slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.id, site.orgId));
  return { site, org: org! };
}

/** Also owners whose account has been stopped: they are to know what happened to their site */
const ownersOf = (tx: Tx, orgId: string) =>
  tx
    .select({ email: users.email, name: users.displayName, uiLocale: users.uiLocale })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), eq(memberships.role, 'owner')));

export interface SiteStop {
  site: { id: string; name: string; address: string };
  org: { name: string; slug: string };
  /** false: it was that way already, and nobody was told again */
  changed: boolean;
}

async function answer(
  tx: Tx,
  site: Site,
  org: SiteStop['org'],
  changed: boolean,
): Promise<SiteStop> {
  const address = `${await sitePublicOrigin(tx, site.id)}/`;
  return { site: { id: site.id, name: site.name, address }, org, changed };
}

/** A stop with another reason replaces the reason, and the owners are told again. The site stays closed all the time */
export async function stopSite(
  by: StoppedBy,
  which: string,
  rawReason: unknown,
): Promise<SiteStop> {
  const reason = Reason.parse(rawReason);
  return withSystem(by.db, async (tx) => {
    const { site, org } = await holdSite(tx, which);
    const changed = !site.suspendedAt || site.suspendedReason !== reason;
    const out = await answer(tx, site, org, changed);
    if (!changed) return out;
    const now = new Date();
    await tx
      .update(sites)
      .set({ suspendedAt: site.suspendedAt ?? now, suspendedReason: reason, updatedAt: now })
      .where(eq(sites.id, site.id));
    const ended = await tx
      .update(sitePublications)
      .set({ status: 'failed', error: SITE_STOPPED, finishedAt: now, updatedAt: now })
      .where(and(eq(sitePublications.siteId, site.id), inArray(sitePublications.status, ACTIVE)))
      .returning({ jobId: sitePublications.jobId });
    for (const { jobId } of ended) if (jobId) await requestJobCancel(tx, jobId);
    await recordAudit(tx, {
      orgId: site.orgId,
      actorUserId: by.user?.id ?? null,
      action: 'site.suspend',
      targetType: 'site',
      targetId: site.id,
      data: { via: by.user ? 'ops' : 'admin-cli', reason },
    });
    for (const owner of await ownersOf(tx, site.orgId))
      await queueEmail(tx, {
        to: owner.email,
        kind: 'site.stopped',
        ...memberMail('site.stopped', owner, org.name, {
          site: site.name,
          address: out.site.address,
          reason,
          url: appUrl(`/app/${org.slug}/support`),
        }),
      });
    return out;
  });
}

export async function resumeSite(by: StoppedBy, which: string): Promise<SiteStop> {
  return withSystem(by.db, async (tx) => {
    const { site, org } = await holdSite(tx, which);
    const out = await answer(tx, site, org, !!site.suspendedAt);
    if (!site.suspendedAt) return out;
    await tx
      .update(sites)
      .set({ suspendedAt: null, suspendedReason: null, updatedAt: new Date() })
      .where(eq(sites.id, site.id));
    await recordAudit(tx, {
      orgId: site.orgId,
      actorUserId: by.user?.id ?? null,
      action: 'site.resume',
      targetType: 'site',
      targetId: site.id,
      data: {
        via: by.user ? 'ops' : 'admin-cli',
        reason: site.suspendedReason,
        since: site.suspendedAt.toISOString(),
      },
    });
    const { servesPublicSites } = await loadEntitlements(tx, site.orgId);
    const online = !!site.publishedPublicationId && !site.archivedAt && servesPublicSites;
    for (const owner of await ownersOf(tx, site.orgId))
      await queueEmail(tx, {
        to: owner.email,
        kind: 'site.resumed',
        ...memberMail('site.resumed', owner, org.name, {
          site: site.name,
          online,
          url: online ? out.site.address : appUrl(`/app/${org.slug}`),
        }),
      });
    return out;
  });
}
