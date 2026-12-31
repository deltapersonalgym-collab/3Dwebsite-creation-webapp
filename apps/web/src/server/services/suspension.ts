/**
 * Stopping a site or an account (terms of use, 「利用の停止」). An operator does it in /ops or on the command line, and
 * only an operator can undo it: nothing that the customer does lifts a stop.
 *
 * A stopped site is closed to visitors: all its addresses answer 410 (publish/serve.ts), shared drafts do not open, and
 * nothing new of it goes online (`assertNotStopped`). Its people keep their work: they edit, export and delete as before.
 * They read the reason in a mail and on the screens.
 *
 * A stopped account cannot log in, and nothing goes on in its name (`resolveOrgContext`). Its organizations stay as they
 * are, with sites that are online: they belong to the other members too. Closing those is a second decision.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { inLanguage } from '@/lib/public-pages';
import { loadEntitlements } from '../billing/entitlements';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import {
  memberships,
  organizations,
  previewShares,
  siteDomains,
  sitePublications,
  sessions,
  sites,
  users,
  type Site,
  type User,
} from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { AppError, notFound } from '../errors';
import { releaseForMember } from '../forms/addresses';
import { requestJobCancel } from '../jobs/queue';
import { queueEmail } from '../mail';
import { languageOf, memberMail } from '../mail/members';
import { hostOfAddress, subdomainOf } from '../publish/hosts';
import { closeWaysIn } from './accounts';
import { recordAudit } from './audit';
import { holdOrg, lockSite } from './context';
import { sitePublicOrigin, siteUrl } from './domains';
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

/** The page with our address, which is open to people who cannot log in */
const legalUrl = (to: Parameters<typeof languageOf>[0]) =>
  appUrl(inLanguage(languageOf(to), '/legal'));

/** The host of a site belongs to it once this has been verified: anybody can type in the domain of somebody else */
const ofTheSite = inArray(siteDomains.status, ['verified', 'active']);

/** The address of a shared draft. What follows opens it, so it is not repeated in a message or a log */
const SHARE = /\/share\/([\w-]{20,64})(?![\w-])/;

/** @param which an address of the site as somebody reported it, or its id */
export async function findSite(
  tx: Tx,
  which: string,
): Promise<{ id: string; orgId: string; name: string } | null> {
  const columns = { id: sites.id, orgId: sites.orgId, name: sites.name };
  if (isUuid(which)) {
    const [site] = await tx.select(columns).from(sites).where(eq(sites.id, which));
    return site ?? null;
  }
  const token = SHARE.exec(which)?.[1];
  if (token) {
    // Also one that has run out or was taken back since. On whatever host: nobody can guess a token
    const [site] = await tx
      .select(columns)
      .from(previewShares)
      .innerJoin(sites, eq(sites.id, previewShares.siteId))
      .where(eq(previewShares.token, token));
    if (site) return site;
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
        .where(and(eq(siteDomains.hostname, host), ofTheSite));
  return site ?? null;
}

/** The site with its organization, locked in the order of every other change (holdOrg) */
async function holdSite(tx: Tx, which: string) {
  const found = await findSite(tx, which);
  if (!found && isUuid(which)) throw notFound('サイト');
  if (!found)
    throw new AppError(
      404,
      'not_found',
      `「${which.replace(SHARE, '/share/…')}」のサイトが見つかりません。公開ページか限定共有のアドレスを、そのまま貼り付けてください`,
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
    .select({
      email: users.email,
      name: users.displayName,
      uiLocale: users.uiLocale,
      disabledAt: users.disabledAt,
    })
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
          url: owner.disabledAt ? legalUrl(owner) : appUrl(`/app/${org.slug}/support`),
          stopped: !!owner.disabledAt,
        }),
      });
    return out;
  });
}

/** What keeps a site offline that is not stopped any more, and the page where that is changed. Null: it is online */
async function nextStep(tx: Tx, site: Site, slug: string) {
  const app = `/app/${slug}`;
  const e = await loadEntitlements(tx, site.orgId);
  if (e.deletionScheduledFor) return { now: 'deletion' as const, url: appUrl(`${app}/settings`) };
  if (!e.servesPublicSites) return { now: 'ended' as const, url: appUrl(`${app}/billing`) };
  if (site.archivedAt)
    return { now: 'archived' as const, url: appUrl(`${app}/sites/${site.id}/publish`) };
  if (!site.publishedPublicationId) return { now: 'unpublished' as const, url: appUrl(app) };
  return null;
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
    const next = await nextStep(tx, site, org.slug);
    const online = { now: 'online' as const, url: out.site.address };
    for (const owner of await ownersOf(tx, site.orgId))
      await queueEmail(tx, {
        to: owner.email,
        kind: 'site.resumed',
        ...memberMail('site.resumed', owner, org.name, {
          site: site.name,
          ...(!next ? online : owner.disabledAt ? { now: 'offline', url: '' } : next),
        }),
      });
    return out;
  });
}

export interface AccountStop {
  user: { id: string; email: string; name: string };
  /** false: it was that way already, and nobody was told again */
  changed: boolean;
}

/** @param which the mail address of the person, or the id of the account */
async function holdAccount(tx: Tx, which: string): Promise<User> {
  const [user] = await tx
    .select()
    .from(users)
    .where(isUuid(which) ? eq(users.id, which) : eq(users.email, which.trim().toLowerCase()))
    .for('update');
  if (!user) throw notFound(isUuid(which) ? 'アカウント' : `「${which}」のアカウント`);
  return user;
}

const personOf = ({ id, email, displayName }: User) => ({ id, email, name: displayName });

/** Ends every login too. Those do not come back with `enableAccount`: somebody else may have had one */
export async function disableAccount(
  by: StoppedBy,
  which: string,
  rawReason: unknown,
): Promise<AccountStop> {
  const reason = Reason.parse(rawReason);
  return withSystem(by.db, async (tx) => {
    const user = await holdAccount(tx, which);
    if (user.platformRole === 'operator')
      throw new AppError(
        409,
        'account_is_operator',
        `${user.email} は運営者です。先に「operator revoke ${user.email}」で運営者から外してください`,
      );
    const changed = !user.disabledAt || user.disabledReason !== reason;
    if (!changed) return { user: personOf(user), changed };
    const now = new Date();
    await tx
      .update(users)
      .set({ disabledAt: user.disabledAt ?? now, disabledReason: reason, updatedAt: now })
      .where(eq(users.id, user.id));
    // The sessions come last: a login that is being finished right now has become one by then
    await closeWaysIn(tx, user.id);
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    await recordAudit(tx, {
      orgId: null,
      actorUserId: by.user?.id ?? null,
      action: 'account.disable',
      targetType: 'user',
      targetId: user.id,
      data: { via: by.user ? 'ops' : 'admin-cli', reason },
    });
    const to = { name: user.displayName, uiLocale: user.uiLocale };
    await queueEmail(tx, {
      to: user.email,
      kind: 'account.disabled',
      ...memberMail('account.disabled', to, null, {
        reason,
        url: legalUrl(to),
      }),
    });
    return { user: personOf(user), changed };
  });
}

export async function enableAccount(by: StoppedBy, which: string): Promise<AccountStop> {
  return withSystem(by.db, async (tx) => {
    const user = await holdAccount(tx, which);
    if (!user.disabledAt) return { user: personOf(user), changed: false };
    await tx
      .update(users)
      .set({ disabledAt: null, disabledReason: null, updatedAt: new Date() })
      .where(eq(users.id, user.id));
    // They count as a member again. Form messages for them were kept back during the stop
    await releaseForMember(tx, user.id);
    await recordAudit(tx, {
      orgId: null,
      actorUserId: by.user?.id ?? null,
      action: 'account.enable',
      targetType: 'user',
      targetId: user.id,
      data: {
        via: by.user ? 'ops' : 'admin-cli',
        reason: user.disabledReason,
        since: user.disabledAt.toISOString(),
      },
    });
    await queueEmail(tx, {
      to: user.email,
      kind: 'account.enabled',
      ...memberMail('account.enabled', { name: user.displayName, uiLocale: user.uiLocale }, null, {
        url: appUrl('/login'),
      }),
    });
    return { user: personOf(user), changed: true };
  });
}

export interface OpsSite {
  id: string;
  name: string;
  /** Every address that belongs to it, the one that visitors are sent to first */
  addresses: string[];
  /** Whether visitors can open it now */
  online: boolean;
  archivedAt: Date | null;
  stopped: { at: Date; reason: string | null } | null;
}

/** The sites of an organization, with what an operator looks at before they stop one */
export async function sitesOf(tx: Tx, orgId: string): Promise<OpsSite[]> {
  const { servesPublicSites } = await loadEntitlements(tx, orgId);
  const rows = await tx
    .select()
    .from(sites)
    .where(eq(sites.orgId, orgId))
    .orderBy(asc(sites.createdAt));
  const domains = await tx
    .select()
    .from(siteDomains)
    .where(and(eq(siteDomains.orgId, orgId), ofTheSite))
    .orderBy(asc(siteDomains.hostname));
  return rows.map((site) => {
    const own = domains.filter((d) => d.siteId === site.id);
    const main = own.find((d) => d.isPrimary && d.status === 'active');
    const hosts = [
      main?.hostname,
      `${site.subdomain}.${getConfig().SITES_BASE_DOMAIN}`,
      ...own.filter((d) => d !== main).map((d) => d.hostname),
    ];
    return {
      id: site.id,
      name: site.name,
      addresses: hosts.flatMap((host) => (host ? [siteUrl(host)] : [])),
      online:
        servesPublicSites && !!site.publishedPublicationId && !site.archivedAt && !site.suspendedAt,
      archivedAt: site.archivedAt,
      stopped: site.suspendedAt && { at: site.suspendedAt, reason: site.suspendedReason },
    };
  });
}

/** What goes on when the account of a person is stopped: the sites of the organizations that they own */
export async function onlineSitesOfOwner(
  db: Database,
  userId: string,
): Promise<{ name: string; address: string; org: string }[]> {
  return withSystem(db, async (tx) => {
    const orgs = await tx
      .select({ id: organizations.id, name: organizations.name })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.orgId))
      .where(and(eq(memberships.userId, userId), eq(memberships.role, 'owner')))
      .orderBy(asc(organizations.createdAt));
    const found = [];
    for (const org of orgs)
      for (const site of await sitesOf(tx, org.id))
        if (site.online)
          found.push({ name: site.name, address: site.addresses[0]!, org: org.name });
    return found;
  });
}
