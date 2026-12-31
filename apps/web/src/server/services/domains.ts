import { randomBytes } from 'node:crypto';
import { domainToASCII } from 'node:url';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import { enforceLimit } from '../billing/usage';
import { commaList, getConfig } from '../config';
import type { Database } from '../db/client';
import {
  jobs,
  organizations,
  siteDomains,
  sites,
  type DomainProblem,
  type Site,
  type SiteDomain,
} from '../db/schema';
import { asSystemWithin, withOrg, withSystem, type Tx } from '../db/tenant';
import { removeCertificatesLater } from '../domains/cert-removal';
import { CertError, getCertProvider, type CertProvider } from '../domains/certs';
import { DnsError, getDnsLookup, type DnsLookup } from '../domains/dns';
import { notFound } from '../errors';
import { refusal, rule } from '../i18n-errors';
import { enqueueJob } from '../jobs/queue';
import type { JobHandler } from '../jobs/worker';
import { requestPublic } from '../net/public-request';
import { alertOnJobFailure } from '../ops/alerts';
import { hostRulesFromEnv, isIpLiteral } from '../publish/hosts';
import { recordAudit } from './audit';
import {
  activeSite,
  assertNotStopped,
  inOrg,
  lockSite,
  requirePermission,
  type OrgContext,
} from './context';

export const CERT_JOB = 'domain.certificate';
export const VERIFY_PREFIX = '_voxigon-verify';

const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const RESERVED_TLDS = ['local', 'internal', 'invalid', 'test', 'example', 'onion', 'arpa'];

/** 公開用サブドメインに使えない名前（運営で使う・紛らわしい） */
export const RESERVED_SUBDOMAINS = new Set([
  'www',
  'app',
  'api',
  'admin',
  'mail',
  'smtp',
  'static',
  'cdn',
  'assets',
  'status',
  'help',
  'support',
  'docs',
  'preview',
  'share',
  'login',
  'auth',
  'edge',
  'ns1',
  'ns2',
]);

export const SubdomainInput = z.object({
  subdomain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/, rule('subdomain_format')),
});

/**
 * 入力されたドメイン名を正規化する（小文字・punycode・末尾のドットなし）。
 * 運営のドメイン・IPアドレス・予約済みのドメインは受け付けない。
 */
export function normalizeDomainInput(raw: string): string {
  const config = getConfig();
  let h = raw.trim().toLowerCase();
  if (h.includes('://')) {
    try {
      h = new URL(h).hostname;
    } catch {
      throw refusal(400, 'domain_format');
    }
  }
  h = h
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
  const ascii = domainToASCII(h);
  if (!ascii || isIpLiteral(ascii)) throw refusal(400, 'domain_format');
  const labels = ascii.split('.');
  if (
    ascii.length > 253 ||
    labels.length < 2 ||
    labels.some((l) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) ||
    /^\d+$/.test(labels.at(-1)!)
  ) {
    throw refusal(400, 'domain_format');
  }
  const tld = labels.at(-1)!;
  const devAllowed =
    (config.APP_ENV === 'development' || config.APP_ENV === 'test') && tld === 'localhost';
  if ((tld === 'localhost' && !devAllowed) || RESERVED_TLDS.includes(tld)) {
    throw refusal(400, 'domain_unusable');
  }
  const base = config.SITES_BASE_DOMAIN;
  const rules = hostRulesFromEnv(process.env);
  if (ascii === base || ascii.endsWith(`.${base}`)) {
    throw refusal(400, 'domain_is_subdomain', { base });
  }
  for (const app of rules.appHosts) {
    // 管理画面のホスト名とその配下（localhost は開発用のため配下を許す）
    if (ascii === app || (app !== 'localhost' && ascii.endsWith(`.${app}`)))
      throw refusal(400, 'domain_unusable');
  }
  return ascii;
}

export interface DnsInstructions {
  txt: { name: string; value: string };
  cname: { name: string; value: string };
  a: string[];
  aaaa: string[];
}

export interface DomainView {
  id: string;
  siteId: string;
  hostname: string;
  status: SiteDomain['status'];
  isPrimary: boolean;
  verifiedAt: Date | null;
  lastCheckedAt: Date | null;
  lastError: DomainProblem | null;
  certStatus: SiteDomain['certStatus'];
  certSimulated: boolean;
  certIssuedAt: Date | null;
  url: string;
  dns: DnsInstructions;
}

function instructions(d: SiteDomain, subdomain: string): DnsInstructions {
  const c = getConfig();
  return {
    txt: { name: `${VERIFY_PREFIX}.${d.hostname}`, value: d.verificationToken },
    cname: {
      name: d.hostname,
      value: c.DOMAIN_CNAME_TARGET ?? `${subdomain}.${c.SITES_BASE_DOMAIN}`,
    },
    a: commaList(c.DOMAIN_A_RECORDS),
    aaaa: commaList(c.DOMAIN_AAAA_RECORDS),
  };
}

function toView(d: SiteDomain, subdomain: string): DomainView {
  return {
    id: d.id,
    siteId: d.siteId,
    hostname: d.hostname,
    status: d.status,
    isPrimary: d.isPrimary,
    verifiedAt: d.verifiedAt,
    lastCheckedAt: d.lastCheckedAt,
    lastError: d.lastError ?? null,
    certStatus: d.certStatus,
    certSimulated: d.certSimulated,
    certIssuedAt: d.certIssuedAt,
    url: siteUrl(d.hostname),
    dns: instructions(d, subdomain),
  };
}

async function loadDomain(tx: Tx, ctx: OrgContext, siteId: string, domainId: string) {
  if (!isUuid(domainId)) throw notFound('ドメイン');
  const [d] = await tx
    .select()
    .from(siteDomains)
    .where(
      and(
        eq(siteDomains.id, domainId),
        eq(siteDomains.siteId, siteId),
        eq(siteDomains.orgId, ctx.orgId),
        ne(siteDomains.status, 'released'),
      ),
    )
    .for('update');
  if (!d) throw notFound('ドメイン');
  return d;
}

/** The domains of a site, the oldest first */
const domainsOf = (tx: Tx, { orgId, siteId }: Pick<SiteDomain, 'orgId' | 'siteId'>) =>
  tx
    .select()
    .from(siteDomains)
    .where(
      and(
        eq(siteDomains.siteId, siteId),
        eq(siteDomains.orgId, orgId),
        ne(siteDomains.status, 'released'),
      ),
    )
    .orderBy(asc(siteDomains.createdAt), asc(siteDomains.id));

/**
 * Which domain becomes the main one when `leaving` goes: the oldest other one in service. With none, visitors of every
 * domain would be sent on to the address at voxigon. A site that has no main domain now keeps it that way.
 */
const successorOf = (leaving: SiteDomain, all: SiteDomain[]) =>
  (leaving.isPrimary && all.find((d) => d.id !== leaving.id && d.status === 'active')) || null;

/**
 * @param gone The domain as it was before it left its site, which has to be locked
 * @returns The hostname of the new main domain, if there is a new one
 */
async function passOnPrimary(tx: Tx, gone: SiteDomain): Promise<string | null> {
  const next = successorOf(gone, await domainsOf(tx, gone));
  if (!next) return null;
  await tx
    .update(siteDomains)
    .set({ isPrimary: true, updatedAt: new Date() })
    .where(eq(siteDomains.id, next.id));
  return next.hostname;
}

export interface PublishSettings {
  subdomain: string;
  subdomainUrl: string;
  sitesBaseDomain: string;
  /** With the hostname that becomes the main domain when this one goes */
  domains: (DomainView & { successor: string | null })[];
  certDriver: string;
  certSimulated: boolean;
}

export async function getPublishSettings(
  ctx: OrgContext,
  siteId: string,
): Promise<PublishSettings> {
  requirePermission(ctx, 'site.view');
  const c = getConfig();
  return inOrg(ctx, async (tx) => {
    const site = await activeSite(tx, ctx, siteId);
    const rows = await domainsOf(tx, { orgId: ctx.orgId, siteId });
    return {
      subdomain: site.subdomain,
      subdomainUrl: siteUrl(`${site.subdomain}.${c.SITES_BASE_DOMAIN}`),
      sitesBaseDomain: c.SITES_BASE_DOMAIN,
      domains: rows.map((d) => ({
        ...toView(d, site.subdomain),
        successor: successorOf(d, rows)?.hostname ?? null,
      })),
      certDriver: c.CERT_DRIVER,
      certSimulated: c.CERT_DRIVER === 'simulated',
    };
  });
}

/** What an archived site is still connected to. Its domains count in the plan until somebody removes them */
export async function connectedDomains(ctx: OrgContext, siteId: string) {
  requirePermission(ctx, 'site.view');
  if (!isUuid(siteId)) throw notFound('サイト');
  const rows = await inOrg(ctx, (tx) => domainsOf(tx, { orgId: ctx.orgId, siteId }));
  return rows.map((d) => ({
    id: d.id,
    hostname: d.hostname,
    isPrimary: d.isPrimary,
    successor: successorOf(d, rows)?.hostname ?? null,
  }));
}

/**
 * 公開サイトのURL。本番（APP_BASE_URL が https）は https・ポートなし。
 * 開発・試験は管理画面と同じ scheme・ポートで開く（同じサーバーがホスト名で振り分ける）
 */
export function siteUrl(hostname: string) {
  const base = new URL(getConfig().APP_BASE_URL);
  if (base.protocol === 'https:') return `https://${hostname}/`;
  return `http://${hostname}${base.port ? `:${base.port}` : ''}/`;
}

/** 公開サイトのオリジン（HTTPS を確認した主ドメイン、なければサブドメイン。末尾の / なし） */
export async function sitePublicOrigin(tx: Tx, siteId: string): Promise<string | null> {
  const [row] = await tx
    .select({ subdomain: sites.subdomain })
    .from(sites)
    .where(eq(sites.id, siteId));
  if (!row) return null;
  const [primary] = await tx
    .select({ hostname: siteDomains.hostname })
    .from(siteDomains)
    .where(
      and(
        eq(siteDomains.siteId, siteId),
        eq(siteDomains.status, 'active'),
        eq(siteDomains.isPrimary, true),
      ),
    )
    .orderBy(desc(siteDomains.updatedAt))
    .limit(1);
  const host = primary?.hostname ?? `${row.subdomain}.${getConfig().SITES_BASE_DOMAIN}`;
  return siteUrl(host).replace(/\/$/, '');
}

/** 公開用サブドメインを変える（全組織で一意。旧サブドメインはすぐに使えなくなる） */
export async function updateSubdomain(ctx: OrgContext, siteId: string, raw: unknown) {
  requirePermission(ctx, 'site.publish');
  const { subdomain } = SubdomainInput.parse(raw);
  if (RESERVED_SUBDOMAINS.has(subdomain)) throw refusal(400, 'subdomain_reserved');
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    if (site.subdomain === subdomain) return { subdomain };
    // Free for a copy of the site, the address that people have reported would be back at once
    assertNotStopped(site);
    // 他の組織のサイトも含めて一意（RLS の外で確かめ、一意制約でも守る）
    const taken = await withSystem(ctx.db, (sys) =>
      sys.select({ id: sites.id }).from(sites).where(eq(sites.subdomain, subdomain)),
    );
    if (taken.length > 0) throw refusal(409, 'subdomain_taken');
    try {
      await tx.update(sites).set({ subdomain, updatedAt: new Date() }).where(eq(sites.id, siteId));
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw refusal(409, 'subdomain_taken');
      throw err;
    }
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'site.subdomain.update',
      targetType: 'site',
      targetId: siteId,
      data: { from: site.subdomain, to: subdomain },
    });
    return { subdomain };
  });
}

const MAX_DOMAINS = 10;

/**
 * An address that people have reported must not come back with the next site of the same organization: as long as the
 * operator has stopped a site, no other site gets a domain that was its own at the time, not even one that has been
 * removed from it since. Has to come before a site gets a domain.
 */
async function assertDomainFree(tx: Tx, ctx: OrgContext, siteId: string, hostname: string) {
  const [stopped] = await tx
    .select({ site: sites.name, reason: sites.suspendedReason })
    .from(siteDomains)
    .innerJoin(sites, eq(sites.id, siteDomains.siteId))
    .where(
      and(
        eq(siteDomains.orgId, ctx.orgId),
        eq(siteDomains.hostname, hostname),
        ne(siteDomains.siteId, siteId),
        isNotNull(siteDomains.verifiedAt),
        isNotNull(sites.suspendedAt),
        or(isNull(siteDomains.releasedAt), gte(siteDomains.releasedAt, sites.suspendedAt)),
      ),
    )
    .limit(1);
  if (stopped) throw refusal(409, 'domain_suspended', stopped);
}

/** 独自ドメインを追加する（所有確認の TXT レコードを案内する） */
export async function addDomain(ctx: OrgContext, siteId: string, raw: unknown) {
  requirePermission(ctx, 'site.publish');
  const { hostname: input } = z.object({ hostname: z.string().max(300) }).parse(raw);
  const hostname = normalizeDomainInput(input);
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    const [existing] = await tx
      .select()
      .from(siteDomains)
      .where(
        and(
          eq(siteDomains.siteId, siteId),
          eq(siteDomains.hostname, hostname),
          ne(siteDomains.status, 'released'),
        ),
      );
    if (existing) return { domain: toView(existing, site.subdomain), created: false };
    await assertDomainFree(tx, ctx, siteId, hostname);
    await enforceLimit(tx, ctx.orgId, 'customDomains');
    const count = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(siteDomains)
      .where(and(eq(siteDomains.siteId, siteId), ne(siteDomains.status, 'released')));
    if ((count[0]?.n ?? 0) >= MAX_DOMAINS)
      throw refusal(400, 'too_many_domains', { max: MAX_DOMAINS });
    // 同じ組織で同じホスト名を使ったことがあれば、確認の値を使い回す（DNS を変えずに付け替えられる）
    const [prior] = await tx
      .select({ token: siteDomains.verificationToken })
      .from(siteDomains)
      .where(and(eq(siteDomains.orgId, ctx.orgId), eq(siteDomains.hostname, hostname)))
      .limit(1);
    const token = prior?.token ?? `voxigon-verify-${randomBytes(16).toString('hex')}`;
    const [row] = await tx
      .insert(siteDomains)
      .values({
        orgId: ctx.orgId,
        siteId,
        hostname,
        verificationToken: token,
        createdBy: ctx.userId,
      })
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'domain.add',
      targetType: 'site',
      targetId: siteId,
      data: { domainId: row!.id, hostname },
    });
    return { domain: toView(row!, site.subdomain), created: true };
  });
}

export type Routing = 'ok' | 'not_pointing' | 'unknown';

/** DNS の向き先が配信先になっているか（案内のための参考。所有確認には使わない） */
async function routingOf(dns: DnsLookup, hostname: string, target: string): Promise<Routing> {
  const c = getConfig();
  const cnames = await dns.cname(hostname).catch(() => []);
  if (cnames.length > 0) {
    return cnames.some((n) => n === target || n.endsWith(`.${c.SITES_BASE_DOMAIN}`))
      ? 'ok'
      : 'not_pointing';
  }
  const want = [...commaList(c.DOMAIN_A_RECORDS), ...commaList(c.DOMAIN_AAAA_RECORDS)];
  if (want.length === 0) return 'unknown';
  const got = [
    ...(await dns.a(hostname).catch(() => [])),
    ...(await dns.aaaa(hostname).catch(() => [])),
  ];
  if (got.length === 0) return 'not_pointing';
  return got.every((ip) => want.includes(ip)) ? 'ok' : 'not_pointing';
}

/**
 * 所有確認。_voxigon-verify.<ホスト名> の TXT に確認の値があれば確認済みにし、証明書の発行を始める。
 * 別の組織・サイトで配信中の同じホスト名は、DNS を管理する者が確認できた時点で手放させる。
 */
export async function verifyDomain(
  ctx: OrgContext,
  siteId: string,
  domainId: string,
  dns: DnsLookup = getDnsLookup(),
): Promise<{ domain: DomainView; verified: boolean; routing: Routing }> {
  requirePermission(ctx, 'site.publish');
  const before = await inOrg(ctx, async (tx) => {
    const site = await activeSite(tx, ctx, siteId);
    const d = await loadDomain(tx, ctx, siteId, domainId);
    return { site, d };
  });
  const target = instructions(before.d, before.site.subdomain).cname.value;
  let found: string[];
  try {
    found = await dns.txt(`${VERIFY_PREFIX}.${before.d.hostname}`);
  } catch (err) {
    const problem: DomainProblem = {
      code: 'dns_error',
      message:
        err instanceof DnsError
          ? err.message
          : 'DNSの問い合わせに失敗しました。時間をおいてお試しください',
    };
    const d = await recordCheck(ctx, before.d.id, problem);
    return { domain: toView(d, before.site.subdomain), verified: false, routing: 'unknown' };
  }
  const routing = await routingOf(dns, before.d.hostname, target);
  if (before.d.status !== 'pending') {
    // 確認済み：向き先を報告する。証明書を待っているか、発行に失敗していれば、すぐに確かめ直す
    const d = await inOrg(ctx, async (tx) => {
      const d = await loadDomain(tx, ctx, siteId, domainId);
      if (d.status === 'verified') await lookAtCertificate(tx, d);
      const now = new Date();
      const [updated] = await tx
        .update(siteDomains)
        .set({
          lastCheckedAt: now,
          lastError: null,
          ...(d.certStatus === 'failed' && { certStatus: 'pending', certDetail: { checks: 0 } }),
          updatedAt: now,
        })
        .where(eq(siteDomains.id, d.id))
        .returning();
      return updated!;
    });
    return { domain: toView(d, before.site.subdomain), verified: true, routing };
  }
  if (!found.includes(before.d.verificationToken)) {
    const d = await recordCheck(ctx, before.d.id, {
      code: 'txt_not_found',
      message:
        found.length > 0
          ? 'TXTレコードの値が一致しません。案内の値をそのまま設定してください'
          : 'TXTレコードが見つかりません。設定の反映には数分〜数時間かかることがあります',
    });
    return { domain: toView(d, before.site.subdomain), verified: false, routing };
  }

  const provider = getCertProvider();
  const holders = (tx: Tx) =>
    tx
      .select()
      .from(siteDomains)
      .where(
        and(
          eq(siteDomains.hostname, before.d.hostname),
          inArray(siteDomains.status, ['verified', 'active']),
          ne(siteDomains.id, before.d.id),
        ),
      );
  const d = await inOrg(ctx, async (tx) => {
    // The site that has the name so far may get another main domain, so it stands still too. Always in this order, and
    // before the domains, so that two changes, or a change and a deletion, never wait for each other
    await asSystemWithin(tx, async () => {
      const others = await holders(tx);
      await tx
        .select({ id: organizations.id })
        .from(organizations)
        .where(inArray(organizations.id, [ctx.orgId, ...others.map((r) => r.orgId)]))
        .orderBy(asc(organizations.id))
        .for('key share');
      await tx
        .select({ id: sites.id })
        .from(sites)
        .where(inArray(sites.id, [siteId, ...others.map((r) => r.siteId)]))
        .orderBy(asc(sites.id))
        .for('update');
    });
    await activeSite(tx, ctx, siteId);
    const d = await loadDomain(tx, ctx, siteId, domainId);
    if (d.status !== 'pending') return d;
    await assertDomainFree(tx, ctx, siteId, d.hostname);
    const now = new Date();
    // 同じホスト名の配信中・確認済みの登録（他の組織・他のサイト）を、同じトランザクションで手放させる
    const released = await asSystemWithin(tx, async () => {
      const rows = await holders(tx).for('update');
      for (const r of rows) {
        await tx
          .update(siteDomains)
          .set({
            status: 'released',
            isPrimary: false,
            releasedAt: now,
            releasedReason: 'verified_elsewhere',
            updatedAt: now,
          })
          .where(eq(siteDomains.id, r.id));
        const newPrimary = await passOnPrimary(tx, r);
        await recordAudit(tx, {
          orgId: r.orgId,
          actorUserId: null,
          action: 'domain.released',
          targetType: 'site',
          targetId: r.siteId,
          data: {
            domainId: r.id,
            hostname: r.hostname,
            reason: 'verified_elsewhere',
            newPrimary,
          },
        });
      }
      return rows;
    });
    const [updated] = await tx
      .update(siteDomains)
      .set({
        status: 'verified',
        verifiedAt: now,
        lastCheckedAt: now,
        lastError: null,
        certStatus: 'pending',
        certDriver: provider.driver,
        certSimulated: provider.simulated,
        certDetail: { checks: 0 },
        updatedAt: now,
      })
      .where(eq(siteDomains.id, d.id))
      .returning();
    await queueLook(tx, d, { n: 0, round: now.getTime() });
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'domain.verify',
      targetType: 'site',
      targetId: siteId,
      data: { domainId: d.id, hostname: d.hostname, released: released.length },
    });
    return updated!;
  });
  return { domain: toView(d, before.site.subdomain), verified: true, routing };
}

async function recordCheck(ctx: OrgContext, domainId: string, problem: DomainProblem) {
  return inOrg(ctx, async (tx) => {
    const [d] = await tx
      .update(siteDomains)
      .set({ lastCheckedAt: new Date(), lastError: problem, updatedAt: new Date() })
      .where(eq(siteDomains.id, domainId))
      .returning();
    return d!;
  });
}

/** 主ドメイン（正規のホスト名）を決める。HTTPS を確認済みのドメインだけ。primary=false で解除 */
export async function setPrimaryDomain(
  ctx: OrgContext,
  siteId: string,
  domainId: string,
  raw: unknown,
) {
  requirePermission(ctx, 'site.publish');
  const { primary } = z.object({ primary: z.boolean() }).parse(raw);
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    const d = await loadDomain(tx, ctx, siteId, domainId);
    if (primary && d.status !== 'active') {
      throw refusal(409, 'domain_not_active');
    }
    await tx
      .update(siteDomains)
      .set({ isPrimary: false, updatedAt: new Date() })
      .where(and(eq(siteDomains.siteId, siteId), eq(siteDomains.isPrimary, true)));
    const [updated] = await tx
      .update(siteDomains)
      .set({ isPrimary: primary, updatedAt: new Date() })
      .where(eq(siteDomains.id, d.id))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'domain.primary',
      targetType: 'site',
      targetId: siteId,
      data: { domainId: d.id, hostname: d.hostname, primary },
    });
    return toView(updated!, site.subdomain);
  });
}

/**
 * ドメインを同じ組織の別のサイトへ付け替える。所有確認・証明書はそのまま引き継ぎ、すぐに付け替え先を配信する。
 * `newPrimary` is the domain that the site it leaves has got as its main one instead.
 */
export async function moveDomain(
  ctx: OrgContext,
  siteId: string,
  domainId: string,
  raw: unknown,
): Promise<DomainView & { newPrimary: string | null }> {
  requirePermission(ctx, 'site.publish');
  const { siteId: targetId } = z.object({ siteId: z.uuid().toLowerCase() }).parse(raw);
  if (targetId === siteId) throw refusal(400, 'domain_move_target');
  return inOrg(ctx, async (tx) => {
    // Always in the same order, so that two changes never wait for each other
    const locked = new Map<string, Site>();
    for (const id of [siteId, targetId].sort()) locked.set(id, await lockSite(tx, ctx, id));
    const target = locked.get(targetId)!;
    // Visitors of a domain that works would find a closed page there
    if (target.suspendedAt) throw refusal(409, 'domain_target_suspended', { site: target.name });
    const d = await loadDomain(tx, ctx, siteId, domainId);
    await assertDomainFree(tx, ctx, targetId, d.hostname);
    // 付け替え先に同じホスト名の登録（未確認など）があれば整理する
    await tx
      .update(siteDomains)
      .set({
        status: 'released',
        releasedAt: new Date(),
        releasedReason: 'moved',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(siteDomains.siteId, targetId),
          eq(siteDomains.hostname, d.hostname),
          ne(siteDomains.status, 'released'),
        ),
      );
    const [moved] = await tx
      .update(siteDomains)
      .set({ siteId: targetId, isPrimary: false, updatedAt: new Date() })
      .where(eq(siteDomains.id, d.id))
      .returning();
    // 付け替え先に主ドメインがなく、HTTPS 確認済みなら主にする
    if (moved!.status === 'active') await ensurePrimary(tx, targetId, moved!.id);
    const newPrimary = await passOnPrimary(tx, d);
    const [final] = await tx.select().from(siteDomains).where(eq(siteDomains.id, d.id));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'domain.move',
      targetType: 'site',
      targetId: targetId,
      data: { domainId: d.id, hostname: d.hostname, fromSiteId: siteId, newPrimary },
    });
    return { ...toView(final!, target.subdomain), newPrimary };
  });
}

async function ensurePrimary(tx: Tx, siteId: string, domainId: string) {
  const [primary] = await tx
    .select({ id: siteDomains.id })
    .from(siteDomains)
    .where(
      and(
        eq(siteDomains.siteId, siteId),
        eq(siteDomains.isPrimary, true),
        ne(siteDomains.status, 'released'),
      ),
    );
  if (!primary)
    await tx.update(siteDomains).set({ isPrimary: true }).where(eq(siteDomains.id, domainId));
}

/**
 * ドメインを外す（すぐに配信しなくなる）。証明書の削除は後から試みる
 * @returns `newPrimary` is the domain that has become the main one instead
 */
export async function removeDomain(
  ctx: OrgContext,
  siteId: string,
  domainId: string,
): Promise<{ removed: true; newPrimary: string | null }> {
  requirePermission(ctx, 'site.publish');
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId, { evenArchived: true });
    const d = await loadDomain(tx, ctx, siteId, domainId);
    await tx
      .update(siteDomains)
      .set({
        status: 'released',
        isPrimary: false,
        releasedAt: new Date(),
        releasedReason: 'removed',
        updatedAt: new Date(),
      })
      .where(eq(siteDomains.id, d.id));
    const newPrimary = await passOnPrimary(tx, d);
    if (d.status !== 'pending') await removeCertificatesLater(tx, [d.hostname]);
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'domain.remove',
      targetType: 'site',
      targetId: siteId,
      data: { domainId: d.id, hostname: d.hostname, newPrimary },
    });
    return { removed: true, newPrimary };
  });
}

// ---------------------------------------------------------------------------
// 証明書の発行確認（ワーカー）
// ---------------------------------------------------------------------------

/** 確認の間隔（秒）。最後の間隔を繰り返し、合計およそ48時間で打ち切る */
const CHECK_DELAYS_S = [5, 15, 30, 60, 120, 300, 600, 1800];
const MAX_CHECKS = 100;
/** The service that issues certificates may be away for a moment. After four minutes the operators hear about it */
const TOLERATED_FAILURES = 5;

/** What the owner of the domain reads. What the service answered is kept in `certDetail` */
const CERT_PROBLEMS: Record<string, string> = {
  cert_api_denied: '証明書を発行するサービスに断られました。運営者に知らせました',
  cert_api_unreachable: '証明書を発行するサービスに接続できません',
};
const certProblem = (err: unknown): DomainProblem => {
  const code = err instanceof CertError ? err.code : 'cert_api_error';
  return {
    code,
    message: CERT_PROBLEMS[code] ?? '証明書を発行するサービスがエラーを返しました',
  };
};

export type HttpsProbe = (hostname: string, siteId: string) => Promise<DomainProblem | null>;

/** HTTPS で /_m/health を取得し、このサイトに届くことを確かめる（証明書の検証あり） */
export const probeHttps: HttpsProbe = async (hostname, siteId) => {
  const config = getConfig();
  const deployed = config.APP_ENV === 'production' || config.APP_ENV === 'staging';
  try {
    const res = await requestPublic(new URL(`https://${hostname}/_m/health`), {
      method: 'GET',
      allowLocal: !deployed,
      timeoutMs: 10_000,
      maxBytes: 4096,
    });
    if (res.status === 200 && healthSite(res.body) === siteId) return null;
    return {
      code: 'https_wrong_target',
      message: 'HTTPSで届きましたが、このサイトではありませんでした',
    };
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException;
    if (code === 'EPRIVATE')
      return { code: 'points_to_private', message: 'ドメインが内部のアドレスを指しています' };
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ENODATA')
      return {
        code: 'dns_not_resolving',
        message: 'ドメインの向き先（CNAME・A）がまだ見つかりません',
      };
    return {
      code: 'https_unreachable',
      message: `HTTPSで表示できません（証明書の発行待ち、またはDNSの向き先の誤り）: ${(message || code || '').slice(0, 200)}`,
    };
  }
};

/** The site id in the answer of /_m/health. The other side can be anybody, so anything else is no answer */
function healthSite(body: Buffer): string | null {
  try {
    const site = (JSON.parse(body.toString('utf8')) as { site?: unknown } | null)?.site;
    return typeof site === 'string' ? site : null;
  } catch {
    return null;
  }
}

/** Goes on with the certificates that a site was waiting for when it was archived */
export async function resumeCertificates(tx: Tx, siteId: string) {
  const waiting = await tx
    .select()
    .from(siteDomains)
    .where(
      and(
        eq(siteDomains.siteId, siteId),
        eq(siteDomains.status, 'verified'),
        eq(siteDomains.certStatus, 'pending'),
      ),
    );
  for (const d of waiting) await lookAtCertificate(tx, d, Number(d.certDetail?.checks ?? 0));
}

/** One of the looks at a certificate until it is there. Those of one round share the time at which the round began */
const queueLook = (tx: Tx, d: SiteDomain, { n, round }: { n: number; round: number }, delayS = 0) =>
  enqueueJob(tx, {
    type: CERT_JOB,
    orgId: d.orgId,
    payload: { domainId: d.id, n, round },
    idempotencyKey: `cert:${d.id}:${round}:${n}`,
    priority: 30,
    maxAttempts: 3,
    runAt: new Date(Date.now() + delayS * 1000),
  });

/** Looks at a certificate at once: with the look that is waiting for its time, or in a new round if there is none */
async function lookAtCertificate(tx: Tx, d: SiteDomain, n = 0) {
  const { rowCount } = await tx
    .update(jobs)
    .set({ runAt: sql`least(${jobs.runAt}, now())` })
    .where(
      and(
        eq(jobs.type, CERT_JOB),
        eq(jobs.orgId, d.orgId),
        inArray(jobs.status, ['queued', 'running']),
        sql`${jobs.payload}->>'domainId' = ${d.id}`,
      ),
    );
  if (!rowCount) await queueLook(tx, d, { n, round: Date.now() });
}

export interface CertHandlerOptions {
  provider?: () => CertProvider;
  probe?: HttpsProbe;
}

export function createCertHandler(options: CertHandlerOptions = {}): JobHandler {
  return {
    type: CERT_JOB,
    async run({ job, db }) {
      const domainId = String(job.payload.domainId ?? '');
      const n = Number(job.payload.n ?? 0);
      const round = Number(job.payload.round ?? 0);
      const orgId = job.orgId;
      if (!orgId || !isUuid(domainId)) return { skipped: 'bad_payload' };
      const d = await withOrg(db, orgId, async (tx) => {
        const [row] = await tx
          .select({ ...getTableColumns(siteDomains), archivedAt: sites.archivedAt })
          .from(siteDomains)
          .innerJoin(sites, eq(sites.id, siteDomains.siteId))
          .where(eq(siteDomains.id, domainId));
        return row ?? null;
      });
      if (!d || d.status !== 'verified') return { skipped: d?.status ?? 'not_found' };
      // Nothing answers at the address of an archived site. resumeCertificates() goes on when it is restored
      if (d.archivedAt) return { skipped: 'site_archived' };
      const provider = (options.provider ?? getCertProvider)();
      const probe = options.probe ?? probeHttps;

      let problem: DomainProblem | null = null;
      let issued = false;
      let detail: Record<string, unknown> = {};
      try {
        const r = n === 0 ? await provider.request(d.hostname) : await provider.check(d.hostname);
        detail = r.detail ?? {};
        if (r.state === 'failed') {
          return finishCert(
            db,
            provider,
            d,
            'failed',
            { code: 'cert_failed', message: '証明書を発行できませんでした' },
            detail,
          );
        }
        issued = r.state === 'issued';
      } catch (err) {
        const answer = (err as Error).message;
        const final = err instanceof CertError && !err.retryable;
        problem = certProblem(err);
        detail = { error: answer };
        // Nobody else would notice: the job itself goes on, and the owner of the domain can do nothing about it
        if (final || n >= TOLERATED_FAILURES)
          await alertOnJobFailure(db, job, {
            code: 'cert_api_error',
            message: answer,
            retryable: !final,
          });
        if (final) return finishCert(db, provider, d, 'failed', problem, detail);
      }
      if (!problem && provider.probe && (issued || provider.driver === 'on_demand')) {
        problem = await probe(d.hostname, d.siteId);
        issued = problem === null;
      } else if (!problem && !issued) {
        problem = { code: 'cert_pending', message: '証明書の発行を待っています' };
      }
      if (issued && !problem) {
        return finishCert(db, provider, d, 'issued', null, detail);
      }
      if (n + 1 >= MAX_CHECKS) {
        return finishCert(
          db,
          provider,
          d,
          'failed',
          {
            code: 'cert_timeout',
            message:
              '証明書を確認できませんでした。DNSの向き先を見直してから、「もう一度確認」を押してください',
          },
          detail,
        );
      }
      // 時間をおいて再確認する
      const delay = CHECK_DELAYS_S[Math.min(n, CHECK_DELAYS_S.length - 1)]!;
      return withOrg(db, orgId, async (tx) => {
        const { rowCount } = await tx
          .update(siteDomains)
          .set({
            lastError: problem,
            certCheckedAt: new Date(),
            certDetail: { ...detail, checks: n + 1 },
            updatedAt: new Date(),
          })
          .where(and(eq(siteDomains.id, d.id), eq(siteDomains.status, 'verified')));
        if (!rowCount) return cameTooLate(tx, d);
        await queueLook(tx, d, { n: n + 1, round }, delay);
        return { domainId: d.id, state: 'pending', next: delay };
      });
    },
  };
}

/**
 * The domain was removed, or went with its organization, while the service was asked for its certificate. What was
 * removed then may be back now.
 */
async function cameTooLate(tx: Tx, d: SiteDomain) {
  await removeCertificatesLater(tx, [d.hostname]);
  return { skipped: 'gone' };
}

async function finishCert(
  db: Database,
  provider: CertProvider,
  d: SiteDomain,
  state: 'issued' | 'failed',
  problem: DomainProblem | null,
  detail: Record<string, unknown>,
) {
  const now = new Date();
  return withOrg(db, d.orgId, async (tx) => {
    // Two domains of a site can get their certificates at the same moment. Only one of them becomes the main one
    await tx.select({ id: sites.id }).from(sites).where(eq(sites.id, d.siteId)).for('update');
    const [updated] = await tx
      .update(siteDomains)
      .set(
        state === 'issued'
          ? {
              status: 'active',
              certStatus: 'issued',
              certDriver: provider.driver,
              certSimulated: provider.simulated,
              certIssuedAt: now,
              certCheckedAt: now,
              certDetail: detail,
              lastError: null,
              updatedAt: now,
            }
          : {
              certStatus: 'failed',
              certCheckedAt: now,
              certDetail: detail,
              lastError: problem,
              updatedAt: now,
            },
      )
      .where(and(eq(siteDomains.id, d.id), eq(siteDomains.status, 'verified')))
      .returning();
    if (!updated) return cameTooLate(tx, d);
    if (state === 'issued') await ensurePrimary(tx, updated.siteId, d.id);
    await recordAudit(tx, {
      orgId: d.orgId,
      actorUserId: null,
      action: state === 'issued' ? 'domain.active' : 'domain.cert_failed',
      targetType: 'site',
      targetId: updated.siteId,
      data: { domainId: d.id, hostname: d.hostname },
    });
    return { domainId: d.id, state };
  });
}

export const certHandler = createCertHandler();

/**
 * 前段のプロキシ（on_demand）の証明書発行の可否。配信するホスト名（確認済みの独自ドメイン・
 * 既存サイトのサブドメイン）だけを許可し、無関係なホスト名での大量発行を防ぐ。
 */
export async function tlsAllowed(db: Database, hostRaw: string): Promise<boolean> {
  const c = getConfig();
  const host = hostRaw.trim().toLowerCase().replace(/\.$/, '');
  const suffix = `.${c.SITES_BASE_DOMAIN}`;
  return withSystem(db, async (tx) => {
    if (host.endsWith(suffix)) {
      const label = host.slice(0, -suffix.length);
      const rows = await tx
        .select({ id: sites.id })
        .from(sites)
        .where(and(eq(sites.subdomain, label), isNull(sites.archivedAt)));
      return rows.length > 0;
    }
    const rows = await tx
      .select({ id: siteDomains.id })
      .from(siteDomains)
      .where(
        and(eq(siteDomains.hostname, host), inArray(siteDomains.status, ['verified', 'active'])),
      );
    return rows.length > 0;
  });
}
