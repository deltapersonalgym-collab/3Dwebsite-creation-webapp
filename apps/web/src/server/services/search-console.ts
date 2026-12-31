/**
 * 検索データ（Google Search Console）の接続と取り込み（M06）。
 *
 * 1. 「接続する」で Google の同意画面へ（state に組織・サイト・利用者を署名して入れる）
 * 2. 戻り先で認可コードを更新用の鍵に交換し、暗号化して保存（プロパティの選択待ち）
 * 3. 利用者の権限で読めるプロパティ（許可済みプロパティ）から1つを選ぶと、取り込みジョブを積む
 * 4. ジョブ search.sync が日別のページ・検索語のデータを取り込む（成果画面を開いたとき、半日ごと）
 *
 * 順位や引用は保証しない。取り込めたデータと期間・取得元をそのまま示す。
 */
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { getConfig } from '../config';
import { openSecret, sealSecret, signToken, verifyToken } from '../crypto/secrets';
import type { Database } from '../db/client';
import {
  organizations,
  siteDomains,
  siteSearchConnections,
  siteSearchDaily,
  sites,
  type SiteSearchConnection,
} from '../db/schema';
import { withOrg, type Tx } from '../db/tenant';
import { AppError, notFound } from '../errors';
import { refusal } from '../i18n-errors';
import { enqueueJob } from '../jobs/queue';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import {
  getSearchProvider,
  SearchProviderError,
  type SearchContext,
  type SearchProperty,
} from '../search/provider';
import { recordAudit } from './audit';
import {
  activeSite,
  inOrg,
  lockSite,
  openOrg,
  requirePermission,
  type OrgContext,
} from './context';
import { isUuid, liveManifest } from './publications';

export const SEARCH_SYNC_JOB = 'search.sync';
const STATE_PURPOSE = 'search-oauth';
const STATE_TTL_S = 15 * 60;
/** 初回に取り込む日数（Search Console は直近16か月まで） */
const INITIAL_DAYS = 90;
/** 確定前のデータを取り直す日数 */
const REFETCH_DAYS = 4;
const STALE_MS = 12 * 60 * 60 * 1000;

interface OAuthState {
  o: string;
  s: string;
  u: string;
  e: number;
}

export const searchCallbackUrl = () =>
  new URL('/api/v1/integrations/search-console/callback', getConfig().APP_BASE_URL).toString();

/** 日本時間の今日から n 日前（YYYY-MM-DD） */
export function jstDay(offsetDays = 0, now = Date.now()): string {
  const d = new Date(now + 9 * 3600_000);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/** サイトのホスト名（サブドメインと配信中の独自ドメイン）と公開中のページ */
async function searchContext(tx: Tx, orgId: string, siteId: string): Promise<SearchContext> {
  const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
  const domains = await tx
    .select({ hostname: siteDomains.hostname })
    .from(siteDomains)
    .where(and(eq(siteDomains.siteId, siteId), eq(siteDomains.status, 'active')));
  const manifest = await liveManifest(tx, orgId, siteId);
  return {
    hosts: [
      ...domains.map((d) => d.hostname),
      ...(site ? [`${site.subdomain}.${getConfig().SITES_BASE_DOMAIN}`] : []),
    ],
    pages: Object.entries(manifest?.pages ?? {}).map(([slug, p]) => ({
      path: slug ? `/${slug}` : '/',
      title: p.title,
    })),
  };
}

/** プロパティがサイトのホスト名のどれかを指しているか */
export function propertyMatches(property: string, hosts: string[]): boolean {
  const host = property.startsWith('sc-domain:')
    ? property.slice('sc-domain:'.length)
    : (() => {
        try {
          return new URL(property).hostname;
        } catch {
          return '';
        }
      })();
  if (!host) return false;
  return hosts.some((h) =>
    property.startsWith('sc-domain:') ? h === host || h.endsWith(`.${host}`) : h === host,
  );
}

export interface SearchStatusView {
  /** none：運営者が接続方式を設定していない */
  available: boolean;
  simulated: boolean;
  state: 'not_connected' | 'pending_property' | 'connected' | 'error';
  property: string | null;
  lastSyncedAt: string | null;
  dataFrom: string | null;
  dataTo: string | null;
  error: { code: string; message: string } | null;
}

export function searchStatusOf(conn: SiteSearchConnection | null | undefined): SearchStatusView {
  const provider = getSearchProvider();
  return {
    available: provider !== null,
    simulated: conn ? conn.provider === 'simulated' : (provider?.simulated ?? false),
    state: conn ? conn.status : 'not_connected',
    property: conn?.property ?? null,
    lastSyncedAt: conn?.lastSyncedAt?.toISOString() ?? null,
    dataFrom: conn?.dataFrom ?? null,
    dataTo: conn?.dataTo ?? null,
    error: conn?.lastError ?? null,
  };
}

export async function loadConnection(tx: Tx, siteId: string) {
  const [conn] = await tx
    .select()
    .from(siteSearchConnections)
    .where(eq(siteSearchConnections.siteId, siteId));
  return conn ?? null;
}

/** 接続を始める：Google の同意画面の URL（模擬では直接戻り先）を返す */
export async function startSearchConnect(
  ctx: OrgContext,
  siteId: string,
): Promise<{ authorizeUrl: string }> {
  requirePermission(ctx, 'analytics.manage');
  const provider = getSearchProvider();
  if (!provider) throw refusal(409, 'search_not_available');
  await inOrg(ctx, (tx) => activeSite(tx, ctx, siteId));
  const state = signToken(STATE_PURPOSE, {
    o: ctx.orgId,
    s: siteId,
    u: ctx.userId,
    e: Math.floor(Date.now() / 1000) + STATE_TTL_S,
  } satisfies OAuthState);
  return { authorizeUrl: provider.authorizeUrl(state, searchCallbackUrl()) };
}

/**
 * Google から戻ったとき：state を確かめ、認可コードを更新用の鍵に交換して保存する。
 * @returns 成果画面のパス（結果をクエリに付ける）
 */
export async function completeSearchConnect(
  db: Database,
  userId: string,
  q: { code: string | null; state: string | null; error: string | null },
): Promise<string> {
  const st = q.state ? verifyToken<OAuthState>(STATE_PURPOSE, q.state) : null;
  if (!st || typeof st.o !== 'string' || typeof st.s !== 'string')
    throw refusal(400, 'search_state_invalid');
  if (st.e * 1000 < Date.now()) throw refusal(400, 'search_state_expired');
  // 同じ利用者が始めた手続きだけを受け付ける（他人の同意画面の結果を結び付けない）
  if (st.u !== userId) throw refusal(403, 'search_state_user');
  const ctx = await openOrg(db, userId, st.o, 'analytics.manage');
  // organizations も組織ごとの RLS の対象なので、組織の文脈で読む（文脈なしでは行が見えず URL が壊れる）
  const [org] = await withOrg(db, st.o, (tx) =>
    tx.select({ slug: organizations.slug }).from(organizations).where(eq(organizations.id, st.o)),
  );
  if (!org) throw notFound('組織');
  const back = (result: string) =>
    `/app/${org.slug}/sites/${st.s}/insights?search=${encodeURIComponent(result)}`;
  if (q.error || !q.code) return back(q.error === 'access_denied' ? 'denied' : 'failed');
  // Before the code is used, so that Google does not hold a permission of which nothing is known here
  await inOrg(ctx, (tx) => activeSite(tx, ctx, st.s));
  const provider = getSearchProvider();
  if (!provider) return back('unavailable');
  let refreshToken: string;
  try {
    ({ refreshToken } = await provider.exchangeCode(q.code, searchCallbackUrl()));
  } catch (err) {
    log.warn('search.exchange_failed', {
      siteId: st.s,
      code: err instanceof SearchProviderError ? err.code : 'unknown',
    });
    return back('failed');
  }
  await inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, st.s);
    const before = await loadConnection(tx, st.s);
    const values = {
      provider: provider.name,
      status: 'pending_property' as const,
      refreshTokenEnc: sealSecret(refreshToken),
      property: null,
      lastError: null,
      connectedBy: userId,
      updatedAt: new Date(),
    };
    await tx
      .insert(siteSearchConnections)
      .values({ siteId: st.s, orgId: ctx.orgId, ...values })
      .onConflictDoUpdate({ target: siteSearchConnections.siteId, set: values });
    // 接続し直したら、前のプロパティのデータは使わない
    if (before) await tx.delete(siteSearchDaily).where(eq(siteSearchDaily.siteId, st.s));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: userId,
      action: 'search.authorized',
      targetType: 'site',
      targetId: st.s,
      data: { provider: provider.name },
    });
  });
  return back('choose');
}

export interface PropertyView extends SearchProperty {
  /** サイトのホスト名を指している */
  matchesSite: boolean;
}

/** 許可済みプロパティ（接続した Google アカウントで読めるもの） */
export async function listSearchProperties(
  ctx: OrgContext,
  siteId: string,
): Promise<PropertyView[]> {
  requirePermission(ctx, 'analytics.manage');
  const { conn, sctx } = await inOrg(ctx, async (tx) => {
    await activeSite(tx, ctx, siteId);
    return {
      conn: await loadConnection(tx, siteId),
      sctx: await searchContext(tx, ctx.orgId, siteId),
    };
  });
  if (!conn?.refreshTokenEnc) throw refusal(409, 'search_not_connected');
  const provider = providerFor(conn);
  try {
    const props = await provider.listProperties(openSecret(conn.refreshTokenEnc), sctx);
    return props
      .map((p) => ({ ...p, matchesSite: propertyMatches(p.siteUrl, sctx.hosts) }))
      .sort((a, b) => Number(b.matchesSite) - Number(a.matchesSite));
  } catch (err) {
    if (err instanceof SearchProviderError) {
      await markError(ctx, siteId, err);
      throw new AppError(err.code === 'search_auth' ? 409 : 502, err.code, err.message);
    }
    throw err;
  }
}

function providerFor(conn: SiteSearchConnection) {
  const provider = getSearchProvider();
  if (!provider || provider.name !== conn.provider) throw refusal(409, 'search_provider_changed');
  return provider;
}

async function markError(ctx: OrgContext, siteId: string, err: SearchProviderError) {
  if (err.code !== 'search_auth') return;
  await inOrg(ctx, (tx) =>
    tx
      .update(siteSearchConnections)
      .set({
        status: 'error',
        lastError: { code: err.code, message: err.message },
        updatedAt: new Date(),
      })
      .where(eq(siteSearchConnections.siteId, siteId)),
  );
}

async function enqueueSync(tx: Tx, orgId: string, siteId: string, key: string) {
  await enqueueJob(tx, {
    type: SEARCH_SYNC_JOB,
    orgId,
    payload: { siteId },
    idempotencyKey: `search-sync:${siteId}:${key}`,
    priority: 60,
    maxAttempts: 5,
    timeoutMs: 120_000,
  });
}

/** プロパティを選んで接続を完了し、取り込みを始める */
export async function chooseSearchProperty(
  ctx: OrgContext,
  siteId: string,
  property: string,
): Promise<SearchStatusView> {
  const props = await listSearchProperties(ctx, siteId);
  const chosen = props.find((p) => p.siteUrl === property);
  if (!chosen) throw refusal(400, 'search_property_not_allowed');
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId);
    const before = await loadConnection(tx, siteId);
    if (before?.property && before.property !== property)
      await tx.delete(siteSearchDaily).where(eq(siteSearchDaily.siteId, siteId));
    const [conn] = await tx
      .update(siteSearchConnections)
      .set({
        status: 'connected',
        property,
        lastError: null,
        ...(before?.property !== property
          ? { dataFrom: null, dataTo: null, lastSyncedAt: null }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(siteSearchConnections.siteId, siteId))
      .returning();
    await enqueueSync(tx, ctx.orgId, siteId, `${property}:${Date.now()}`);
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'search.property_chosen',
      targetType: 'site',
      targetId: siteId,
      data: { property, matchesSite: chosen.matchesSite },
    });
    return searchStatusOf(conn);
  });
}

/** 接続を外す（Google 側の認可も取り消し、取り込んだデータを消す） */
export async function disconnectSearch(ctx: OrgContext, siteId: string): Promise<void> {
  requirePermission(ctx, 'analytics.manage');
  const conn = await inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId, { evenArchived: true });
    const c = await loadConnection(tx, siteId);
    await tx.delete(siteSearchDaily).where(eq(siteSearchDaily.siteId, siteId));
    await tx.delete(siteSearchConnections).where(eq(siteSearchConnections.siteId, siteId));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'search.disconnected',
      targetType: 'site',
      targetId: siteId,
    });
    return c;
  });
  const provider = getSearchProvider();
  if (conn?.refreshTokenEnc && provider?.name === conn.provider) {
    await provider.revoke(openSecret(conn.refreshTokenEnc)).catch(() => undefined);
  }
}

/** 接続済みで、取り込みが古ければ取り込みを積む（成果画面を開いたとき） */
export async function ensureSearchFresh(tx: Tx, orgId: string, conn: SiteSearchConnection | null) {
  if (!conn || conn.status !== 'connected') return;
  if (conn.lastSyncedAt && Date.now() - conn.lastSyncedAt.getTime() < STALE_MS) return;
  const half = Math.floor(Date.now() / STALE_MS);
  await enqueueSync(tx, orgId, conn.siteId, `auto:${half}`);
}

/** ジョブ search.sync：日別のページ・検索語のデータを取り込む */
export const searchSyncHandler: JobHandler = {
  type: SEARCH_SYNC_JOB,
  async run({ job, db }) {
    const orgId = job.orgId;
    const siteId = String(job.payload.siteId ?? '');
    if (!orgId || !isUuid(siteId)) throw new JobError('ジョブの内容が不正です', 'bad_payload');
    const loaded = await withOrg(db, orgId, async (tx) => ({
      archived: await tx.$count(sites, and(eq(sites.id, siteId), isNotNull(sites.archivedAt))),
      conn: await loadConnection(tx, siteId),
      sctx: await searchContext(tx, orgId, siteId),
    }));
    const { archived, conn, sctx } = loaded;
    if (archived) return { skipped: 'site_archived' };
    if (!conn || conn.status !== 'connected' || !conn.property || !conn.refreshTokenEnc)
      return { skipped: 'not_connected' };
    const provider = getSearchProvider();
    if (!provider || provider.name !== conn.provider) return { skipped: 'provider_changed' };

    const endDate = jstDay(-1);
    const startDate =
      conn.dataTo && conn.dataTo >= jstDay(-INITIAL_DAYS)
        ? minDay(conn.dataTo, jstDay(-REFETCH_DAYS))
        : jstDay(-INITIAL_DAYS);
    const token = openSecret(conn.refreshTokenEnc);
    const range = { startDate, endDate };
    // Google can take its time. Meanwhile somebody may connect again, choose another property or disconnect.
    const sameConnection = and(
      eq(siteSearchConnections.siteId, siteId),
      eq(siteSearchConnections.refreshTokenEnc, conn.refreshTokenEnc),
      eq(siteSearchConnections.property, conn.property),
    );
    let pages, queries;
    try {
      pages = await provider.query(token, conn.property, range, 'page', sctx);
      queries = await provider.query(token, conn.property, range, 'query', sctx);
    } catch (err) {
      const e =
        err instanceof SearchProviderError
          ? err
          : new SearchProviderError(String(err), 'search_network', true);
      const final = !e.retryable || job.attempts >= job.maxAttempts;
      await withOrg(db, orgId, (tx) =>
        tx
          .update(siteSearchConnections)
          .set({
            ...(e.code === 'search_auth' || e.code === 'search_forbidden'
              ? { status: 'error' as const }
              : {}),
            lastError:
              final || !e.retryable ? { code: e.code, message: e.message } : conn.lastError,
            updatedAt: new Date(),
          })
          .where(sameConnection),
      );
      throw new JobError(e.message, e.code, e.retryable);
    }
    const simulated = provider.simulated;
    const kept = await withOrg(db, orgId, async (tx) => {
      // One at a time per site: another fetch would write the same days, and disconnecting has to leave nothing behind
      await tx
        .select({ id: sites.id })
        .from(sites)
        .where(eq(sites.id, siteId))
        .for('no key update');
      const [now] = await tx.select().from(siteSearchConnections).where(sameConnection);
      // Chosen again after another property: the days before `startDate` have gone, the next job fetches them all
      if (!now || (conn.dataTo && !now.dataTo)) return false;
      // 取り直す期間を入れ替える（確定前の値を最新にする）
      await tx
        .delete(siteSearchDaily)
        .where(
          and(eq(siteSearchDaily.siteId, siteId), sql`${siteSearchDaily.day} >= ${startDate}`),
        );
      const rows = [
        ...pages.map((r) => ({ ...r, kind: 'page' })),
        ...queries.map((r) => ({ ...r, kind: 'query' })),
      ];
      // 同じ日・同じキーが重なったら合算する（URL の違いで同じパスになる場合など）
      const merged = new Map<string, (typeof rows)[number] & { positionSum: number }>();
      for (const r of rows) {
        const k = `${r.date}|${r.kind}|${r.key.slice(0, 500)}`;
        const m = merged.get(k);
        if (m) {
          m.clicks += r.clicks;
          m.impressions += r.impressions;
          m.positionSum += r.position * r.impressions;
        } else
          merged.set(k, {
            ...r,
            key: r.key.slice(0, 500),
            positionSum: r.position * r.impressions,
          });
      }
      const values = [...merged.values()].map((r) => ({
        orgId,
        siteId,
        day: r.date,
        kind: r.kind,
        key: r.key,
        clicks: r.clicks,
        impressions: r.impressions,
        positionSum: r.positionSum,
        simulated,
      }));
      for (let i = 0; i < values.length; i += 1000) {
        await tx.insert(siteSearchDaily).values(values.slice(i, i + 1000));
      }
      await tx
        .update(siteSearchConnections)
        .set({
          lastSyncedAt: new Date(),
          lastError: null,
          dataFrom: now.dataFrom && now.dataFrom < startDate ? now.dataFrom : startDate,
          dataTo: endDate,
          updatedAt: new Date(),
        })
        .where(eq(siteSearchConnections.siteId, siteId));
      return true;
    });
    if (!kept) return { skipped: 'connection_changed' };
    return { pages: pages.length, queries: queries.length, startDate, endDate, simulated };
  },
};

const minDay = (a: string, b: string) => (a < b ? a : b);
