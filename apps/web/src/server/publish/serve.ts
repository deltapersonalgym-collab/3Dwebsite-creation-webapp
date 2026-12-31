import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { negotiateUiLocale } from '@/i18n/locales';
import {
  handleCollect,
  MEASURE_SCRIPT,
  MEASURE_SCRIPT_PATH,
  measureTag,
} from '../analytics/collect';
import {
  EXT_SCRIPT,
  EXT_SCRIPT_PATH,
  extensionStateKey,
  extScriptTag,
  frameOrigins,
  ga4MeasurementId,
  injectExtensionBlocks,
  loadServeExtensions,
  planExtensionBlocks,
  secretReader,
  signingDay,
  type ServeExtension,
} from '../extensions/blocks';
import { getConfig } from '../config';
import { getDb, type Database } from '../db/client';
import type { AnalyticsMode, PublicationFile, PublicationManifest } from '../db/schema';
import { withSystem } from '../db/tenant';
import { loadEntitlements } from '../billing/entitlements';
import { handleDocumentDownload, handleFormRequest } from '../forms/submit';
import { clientIpFrom } from '../http';
import { log } from '../log';
import { own } from '../own';
import { getStorage, type ObjectStorage } from '../storage';
import { addBadge, madeWithBadge } from './badge';
import { HEAD_MARK } from './constants';
import {
  NOTICE_CSP,
  pageFeatures,
  POLICY_VERSION,
  PUBLISHED_ASSET_CSP,
  publishedPageCsp,
  SITE_PERMISSIONS_POLICY,
} from './csp';
import { normalizeHost, subdomainOf } from './hosts';
import { lookupRedirectEvidence } from './redirect-evidence';
import {
  needsRedirectEvidence,
  ORIGIN_MARK,
  redirectTarget,
  robotsTxt,
  sitemapXml,
  type RedirectEvidence,
} from './seo';

/**
 * 公開版の配信。ホスト名 → サイト → 配信中の公開版（不変のスナップショット）を引き、
 * 公開版の一覧（manifest）にあるファイルだけを返す。
 *
 * - 対応は PUBLIC_HOST_CACHE_MS だけ覚える（公開・復元はこの時間内に反映）
 * - DB に一時的に届かないときは、最後に引けた対応で配信を続ける（AI・DB の障害時も公開ページを出す）
 * - ファイルは内容が変わらないため、メモリに置いて使い回す
 */

export interface SiteEntry {
  siteId: string;
  orgId: string;
  subdomain: string;
  /** 正規のホスト名（HTTPS を確認した主ドメイン、なければサブドメイン） */
  canonicalHost: string;
  /** 閲覧の集計の方式（M06）。配信時にスクリプトを差し込む */
  analytics: AnalyticsMode;
  publication: { id: string; number: number; manifest: PublicationManifest } | null;
  /** 公開ページで動かす拡張（有効な導入・承認済みの版。M07） */
  extensions: ServeExtension[];
  /** 拡張の秘密鍵（ブロックの文脈の署名用。対応を覚えている間だけ復号して使い回す） */
  secretOf: (e: ServeExtension) => string | null;
  /** 契約の終了で配信を止めている（M08。訪問者には公開の終了だけを伝える） */
  stopped: boolean;
  /** The operator has stopped the site (services/suspension.ts). Visitors only learn that it is not available */
  suspended: boolean;
  /** The plan puts "Made with voxigon" on the pages (T-103) */
  badge: boolean;
}

interface Cached {
  entry: SiteEntry | null;
  at: number;
}

interface ServeState {
  hosts: Map<string, Cached>;
  bodies: Map<string, Buffer>;
  bodyBytes: number;
  /** 以前の書き手の転送表の値の言語の証拠（公開版・旧URL・ページID → 言語。記録なしは null） */
  redirectEvidence: Map<string, string | null>;
  /** Content-Security-Policy per ETag, for the 304 answers. The ETag covers everything the policy depends on */
  policies: Map<string, string>;
  /** The sites that the operator had stopped at `at` */
  suspended: { ids: ReadonlySet<string>; at: number; asked: number };
}

const g = globalThis as unknown as { __voxigonServe?: ServeState };
function state(): ServeState {
  g.__voxigonServe ??= {
    hosts: new Map(),
    bodies: new Map(),
    bodyBytes: 0,
    redirectEvidence: new Map(),
    policies: new Map(),
    suspended: { ids: new Set(), at: 0, asked: 0 },
  };
  return g.__voxigonServe;
}

const MAX_REDIRECT_EVIDENCE = 5_000;

/**
 * 配信中の公開版の、以前の書き手の転送表の値の言語の証拠を、このサイトの過去の公開版の記録から引く（公開版ごとに覚える）。
 * DB に届かないときは証拠なし（転送しない：別の言語のページへ送らない）。
 */
async function redirectEvidenceFor(
  deps: ServeDeps,
  entry: SiteEntry,
  publicationId: string,
  path: string,
  pageId: string,
): Promise<RedirectEvidence> {
  const st = state();
  const key = `${publicationId}\u0000${path}\u0000${pageId}`;
  let lang = st.redirectEvidence.get(key);
  if (lang === undefined) {
    try {
      lang =
        (await withSystem(deps.db, (tx) =>
          lookupRedirectEvidence(tx, entry.siteId, path, pageId),
        )) ?? null;
    } catch (err) {
      log.warn('serve.redirect_evidence_failed', { site: entry.siteId, error: String(err) });
      return () => undefined;
    }
    if (st.redirectEvidence.size >= MAX_REDIRECT_EVIDENCE) st.redirectEvidence.clear();
    st.redirectEvidence.set(key, lang);
  }
  return (p, id) => (p === path && id === pageId && lang !== null ? lang : undefined);
}

/** 試験用：覚えている対応・ファイルを消す */
export function resetServeCacheForTests() {
  g.__voxigonServe = undefined;
}

const MAX_HOSTS = 10_000;
const MAX_BODY_BYTES = 64 * 1024 * 1024;
const MAX_CACHED_OBJECT = 4 * 1024 * 1024;
const MAX_POLICIES = 5_000;

export interface ServeDeps {
  db: Database;
  storage: ObjectStorage;
  cacheMs: number;
  sitesBaseDomain: string;
  /** 正規URLの scheme。本番（APP_BASE_URL が https）は https */
  httpsOnly: boolean;
  /** Port in the public address (APP_BASE_URL), '' for the default port. Another port in the Host header is ignored */
  publicPort?: string;
  now: () => number;
}

export function defaultServeDeps(): ServeDeps {
  const c = getConfig();
  return {
    db: getDb(),
    storage: getStorage(),
    cacheMs: c.PUBLIC_HOST_CACHE_MS,
    sitesBaseDomain: c.SITES_BASE_DOMAIN,
    httpsOnly: c.APP_BASE_URL.startsWith('https://'),
    publicPort: new URL(c.APP_BASE_URL).port,
    now: Date.now,
  };
}

async function lookupHost(deps: ServeDeps, host: string): Promise<SiteEntry | null> {
  const sub = subdomainOf(host, deps.sitesBaseDomain);
  const { rows, extensions, stopped, badge } = await withSystem(deps.db, async (tx) => {
    const found = await tx.execute<{
      id: string;
      org_id: string;
      subdomain: string;
      pub_id: string | null;
      pub_number: number | null;
      manifest: PublicationManifest | null;
      primary_host: string | null;
      analytics_mode: string | null;
      suspended: boolean;
    }>(sql`
      with target as (
        (select s.id, s.org_id, s.subdomain, s.published_publication_id,
                s.suspended_at is not null as suspended,
                s.analytics_settings->>'mode' as analytics_mode
           from sites s
          where s.archived_at is null and ${sub}::text is not null and s.subdomain = ${sub})
        union all
        (select s.id, s.org_id, s.subdomain, s.published_publication_id,
                s.suspended_at is not null as suspended,
                s.analytics_settings->>'mode' as analytics_mode
           from site_domains d join sites s on s.id = d.site_id
          where d.hostname = ${host} and d.status in ('verified', 'active') and s.archived_at is null)
        limit 1
      )
      select t.id, t.org_id, t.subdomain, t.analytics_mode, t.suspended,
             p.id as pub_id, p.number as pub_number, p.manifest,
             (select d.hostname from site_domains d
               where d.site_id = t.id and d.status = 'active' and d.is_primary
               order by d.updated_at desc limit 1) as primary_host
        from target t
        left join site_publications p
          on p.id = t.published_publication_id and p.status = 'succeeded'
    `);
    const id = found.rows[0]?.id;
    const orgId = found.rows[0]?.org_id;
    // 契約は拡張より先に読む（拡張の読み込みは組織をまたぐ読み取りを途中で戻すため）
    const entitlements = orgId ? await loadEntitlements(tx, orgId) : null;
    return {
      rows: found,
      extensions: id ? await loadServeExtensions(tx, id) : [],
      stopped: entitlements ? !entitlements.servesPublicSites : false,
      badge: entitlements ? !entitlements.features.removeBadge : false,
    };
  });
  const r = rows.rows[0];
  if (!r) return null;
  return {
    siteId: r.id,
    orgId: r.org_id,
    subdomain: r.subdomain,
    canonicalHost: r.primary_host ?? `${r.subdomain}.${deps.sitesBaseDomain}`,
    analytics:
      r.analytics_mode === 'anonymous' || r.analytics_mode === 'consent_required'
        ? r.analytics_mode
        : 'off',
    publication:
      r.pub_id && r.manifest
        ? { id: r.pub_id, number: r.pub_number ?? 0, manifest: r.manifest }
        : null,
    extensions,
    secretOf: secretReader(),
    stopped,
    suspended: r.suspended,
    badge,
  };
}

/** Asks the database, and remembers the answer */
async function askHost(host: string, deps: ServeDeps): Promise<SiteEntry | null> {
  const { hosts } = state();
  const at = deps.now();
  const entry = await lookupHost(deps, host);
  hosts.delete(host);
  hosts.set(host, { entry, at });
  if (hosts.size > MAX_HOSTS) hosts.delete(hosts.keys().next().value!);
  return entry;
}

/**
 * The host that a visitor of this one is sent to, null to stay. Two hosts of a site can be remembered from before and
 * from after a change of its main domain, and would send visitors back and forth: then the database decides. Without
 * a database the page is served where it was asked for.
 */
async function moveTo(host: string, entry: SiteEntry, deps: ServeDeps): Promise<string | null> {
  const { hosts } = state();
  const main = entry.canonicalHost;
  const known = main === host ? undefined : hosts.get(main);
  if (!known || known.entry?.canonicalHost === main) return main === host ? null : main;
  try {
    const now = await askHost(host, deps);
    hosts.delete(main);
    return !now || now.canonicalHost === host ? null : now.canonicalHost;
  } catch (err) {
    log.warn('serve.stale_host', { host, error: String(err) });
    return null;
  }
}

const SUSPENDED_EVERY_MS = 60_000;

/**
 * Keeps in mind which sites the operator has stopped. What this web server remembers of a site can be from before the
 * stop, if nobody has asked for the site since, and it must not come back while the database is away.
 */
async function noteSuspended(deps: ServeDeps): Promise<void> {
  const { suspended } = state();
  const at = deps.now();
  if (at - suspended.asked < SUSPENDED_EVERY_MS) return;
  suspended.asked = at;
  try {
    const { rows } = await withSystem(deps.db, (tx) =>
      tx.execute<{ id: string }>(sql`select id from sites where suspended_at is not null`),
    );
    suspended.ids = new Set(rows.map((r) => r.id));
    suspended.at = at;
  } catch (err) {
    log.warn('serve.suspended_unknown', { error: String(err) });
  }
}

/** ホスト名からサイトを引く（短時間覚える。DB 障害時は最後の結果を使う） */
export async function resolveSite(host: string, deps: ServeDeps): Promise<SiteEntry | null> {
  const s = state();
  const cached = s.hosts.get(host);
  if (cached && deps.now() - cached.at < deps.cacheMs) return cached.entry;
  try {
    const entry = await askHost(host, deps);
    await noteSuspended(deps);
    return entry;
  } catch (err) {
    if (cached) {
      log.warn('serve.stale_host', { host, error: String(err) });
      const { entry, at } = cached;
      const suspended = !!entry && s.suspended.at >= at && s.suspended.ids.has(entry.siteId);
      return suspended ? { ...entry, suspended } : entry;
    }
    throw err;
  }
}

async function readFile(deps: ServeDeps, file: PublicationFile): Promise<Buffer | null> {
  const s = state();
  const hit = s.bodies.get(file.key);
  if (hit) {
    s.bodies.delete(file.key);
    s.bodies.set(file.key, hit);
    return hit;
  }
  const obj = await deps.storage.get(file.key).catch((err: unknown) => {
    // 保存先の障害は「ファイルがない」と同じ案内（503）にする
    log.error('serve.storage_failed', { key: file.key, error: String(err) });
    return null;
  });
  if (!obj) return null;
  if (obj.body.length <= MAX_CACHED_OBJECT) {
    s.bodies.set(file.key, obj.body);
    s.bodyBytes += obj.body.length;
    while (s.bodyBytes > MAX_BODY_BYTES && s.bodies.size > 0) {
      const [k, v] = s.bodies.entries().next().value!;
      s.bodies.delete(k);
      s.bodyBytes -= v.length;
    }
  }
  return obj.body;
}

function securityHeaders(https: boolean): Record<string, string> {
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    ...(https ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 運営側の簡単な案内ページ（サイトが見つからない・未公開・一時障害） */
/** Pages of our own, for a visitor whose site we cannot show. We do not know its language, but that of the visitor */
const NOTICES = {
  bad_host: {
    status: 400,
    ja: ['ホスト名が不正です', 'アドレスをご確認ください。'],
    en: ['This address is not valid', 'Please check the address.'],
    ko: ['주소가 올바르지 않습니다', '주소를 확인해 주세요.'],
  },
  unknown_site: {
    status: 404,
    ja: ['サイトが見つかりません', 'アドレスが正しいかご確認ください。'],
    en: ['Site not found', 'Please check that the address is correct.'],
    ko: ['사이트를 찾을 수 없습니다', '주소가 맞는지 확인해 주세요.'],
  },
  not_published: {
    status: 404,
    ja: ['このサイトはまだ公開されていません', '公開までしばらくお待ちください。'],
    en: ['This site is not published yet', 'Please come back later.'],
    ko: ['이 사이트는 아직 공개되지 않았습니다', '공개될 때까지 기다려 주세요.'],
  },
  stopped: {
    status: 410,
    ja: ['このサイトは公開を終了しました', 'ご覧いただきありがとうございました。'],
    en: ['This site is no longer published', 'Thank you for visiting.'],
    ko: ['이 사이트는 공개가 종료되었습니다', '방문해 주셔서 감사합니다.'],
  },
  suspended: {
    status: 410,
    ja: ['このサイトは現在ご覧いただけません', '公開が停止されています。'],
    en: ['This site is not available', 'Its publication has been stopped.'],
    ko: ['현재 이 사이트를 볼 수 없습니다', '공개가 중지되었습니다.'],
  },
  unavailable: {
    status: 503,
    ja: ['一時的に表示できません', 'しばらくしてから、もう一度お試しください。'],
    en: ['This page is temporarily unavailable', 'Please try again in a few minutes.'],
    ko: ['일시적으로 표시할 수 없습니다', '잠시 후 다시 시도해 주세요.'],
  },
} as const;

function notice(req: Request, why: keyof typeof NOTICES, extra: Record<string, string> = {}) {
  const lang = negotiateUiLocale(req.headers.get('accept-language'));
  const { status } = NOTICES[why];
  const [title, body] = NOTICES[why][lang];
  const html =
    `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>` +
    `<style>body{font-family:system-ui,sans-serif;margin:0;padding:15vh 24px;color:#1c1f23;background:#f7f7f5;text-align:center;line-height:1.8}h1{font-size:1.4rem}</style>` +
    `</head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p></body></html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': NOTICE_CSP,
      'x-content-type-options': 'nosniff',
      ...extra,
    },
  });
}

function requestScheme(req: Request, deps: ServeDeps): 'http' | 'https' {
  if (deps.httpsOnly) return 'https';
  const fwd = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (fwd === 'https' || fwd === 'http') return fwd;
  return new URL(req.url).protocol === 'https:' ? 'https' : 'http';
}

/**
 * Port for the absolute URLs of the site (canonical, sitemap, redirects, download links in mails). The Host header is
 * written by the client and these answers may be stored by a cache in front of us, so only our own port is repeated.
 */
function portOf(rawHost: string, deps: ServeDeps): string {
  const port = /:(\d+)$/.exec(rawHost.trim())?.[1];
  return port && port === deps.publicPort ? `:${port}` : '';
}

const shortHash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 10);

function withBody(req: Request, body: Buffer | string | null, init: ResponseInit): Response {
  if (req.method === 'HEAD' || body === null) return new Response(null, init);
  return new Response(typeof body === 'string' ? body : new Uint8Array(body), init);
}

/**
 * 公開サイトへのリクエストに応答する。
 * @param rawHost 元の Host ヘッダー（ポートを含む）
 * @param pathname 公開サイト上のパス（/ から始まる）
 */
export async function serveSite(
  req: Request,
  rawHost: string,
  pathname: string,
  deps: ServeDeps = defaultServeDeps(),
): Promise<Response> {
  const host = normalizeHost(rawHost);
  if (!host) return notice(req, 'bad_host');
  const post = req.method === 'POST' && (pathname.startsWith('/_m/f/') || pathname === '/_m/e');
  if (req.method !== 'GET' && req.method !== 'HEAD' && !post) {
    return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  }

  let entry: SiteEntry | null;
  try {
    entry = await resolveSite(host, deps);
  } catch (err) {
    log.error('serve.lookup_failed', { host, error: String(err) });
    return notice(req, 'unavailable', { 'retry-after': '30' });
  }
  if (!entry) return notice(req, 'unknown_site');

  const scheme = requestScheme(req, deps);
  const https = scheme === 'https';

  // 稼働確認（独自ドメインの HTTPS 確認に使う。どのサイトに届いたかを返す）
  if (pathname === '/_m/health') {
    return Response.json(
      { status: 'ok', host, site: entry.siteId, publication: entry.publication?.number ?? null },
      { headers: { 'cache-control': 'no-store', ...securityHeaders(https) } },
    );
  }

  // Stopped by the operator: before anything that belongs to the site, whether it has a contract or a publication or not
  if (entry.suspended) return notice(req, 'suspended');
  // 契約の終了：ページ・フォーム・資料の配信を止める（検索結果から外れるよう 410。契約の画面の説明と同じ扱い）
  if (entry.stopped) return notice(req, 'stopped');

  const pub = entry.publication;
  if (!pub) return notice(req, 'not_published');
  const manifest = pub.manifest;
  const port = portOf(rawHost, deps);
  const search = new URL(req.url).search;
  const origin = `${scheme}://${host}${port}`;

  // フォームの送信・送信後の案内・資料のダウンロード（M06）
  if (pathname.startsWith('/_m/f/') || pathname.startsWith('/_m/d/')) {
    const site = { siteId: entry.siteId, orgId: entry.orgId, publicationId: pub.id };
    const formDeps = { db: deps.db, storage: deps.storage };
    const res = pathname.startsWith('/_m/f/')
      ? await handleFormRequest(req, pathname, site, manifest.forms, origin, formDeps)
      : await handleDocumentDownload(req, pathname, site, formDeps);
    for (const [k, v] of Object.entries(securityHeaders(https))) res.headers.set(k, v);
    return res;
  }

  // 閲覧の集計（M06）。Cookie・識別子は使わない
  if (pathname === '/_m/e') {
    const ip = clientIpFrom(req.headers, getConfig().CLIENT_IP_HEADER);
    const res = await handleCollect(
      req,
      { siteId: entry.siteId, orgId: entry.orgId, mode: entry.analytics },
      manifest,
      deps.db,
      ip,
    );
    for (const [k, v] of Object.entries(securityHeaders(https))) res.headers.set(k, v);
    return res;
  }
  if (pathname === MEASURE_SCRIPT_PATH || pathname === EXT_SCRIPT_PATH) {
    return withBody(req, pathname === EXT_SCRIPT_PATH ? EXT_SCRIPT : MEASURE_SCRIPT, {
      status: 200,
      headers: {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'public, max-age=31536000, immutable',
        ...securityHeaders(https),
      },
    });
  }

  // 素材・実行ファイル（内容のハッシュを含むURL。どのホスト名でも同じ内容）
  // The icon stands in the head of every page, but some browsers and search engines ask for the old address
  const favicon = pathname === '/favicon.ico';
  if (favicon || pathname.startsWith('/_m/')) {
    const name = favicon ? (manifest.icon ?? '') : pathname.slice('/_m/'.length);
    const file = own(manifest.files, name);
    if (!file) return new Response('Not Found', { status: 404, headers: securityHeaders(https) });
    const etag = `"${file.etag}"`;
    const headers: Record<string, string> = {
      'content-type': file.contentType,
      'cache-control': favicon ? 'public, max-age=3600' : 'public, max-age=31536000, immutable',
      etag,
      ...securityHeaders(https),
      ...(name.startsWith('a/') ? { 'content-security-policy': PUBLISHED_ASSET_CSP } : {}),
    };
    if (req.headers.get('if-none-match') === etag)
      return new Response(null, { status: 304, headers });
    const body = await readFile(deps, file);
    if (!body) {
      log.error('serve.file_missing', { key: file.key, publication: pub.id });
      return notice(req, 'unavailable');
    }
    headers['content-length'] = String(body.length);
    return withBody(req, body, { status: 200, headers });
  }

  // 正規のホスト名へ転送する（サブドメインや主でない独自ドメインから主ドメインへ）
  const main = await moveTo(host, entry, deps);
  if (main) {
    return new Response(null, {
      status: 308,
      headers: {
        location: `${scheme}://${main}${port}${pathname}${search}`,
        // Kept by a browser, it would lead back after the main domain has changed
        'cache-control': 'no-store',
        ...securityHeaders(https),
      },
    });
  }

  // 検索エンジン向け（公開版のページから配信時に作る。正規のホスト名の URL を使う）
  if (pathname === '/robots.txt' || pathname === '/sitemap.xml') {
    const robots = pathname === '/robots.txt';
    const text = robots ? robotsTxt(origin) : sitemapXml(manifest, origin);
    const etag = `"${shortHash(`${pub.id}:${origin}:${pathname}`)}"`;
    const headers: Record<string, string> = {
      'content-type': robots ? 'text/plain; charset=utf-8' : 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=0, must-revalidate',
      etag,
      'x-voxigon-publication': String(pub.number),
      ...securityHeaders(https),
    };
    if (req.headers.get('if-none-match') === etag)
      return new Response(null, { status: 304, headers });
    return withBody(req, text, { status: 200, headers });
  }

  let slug: string;
  try {
    slug = decodeURIComponent(pathname).replace(/^\/+|\/+$/g, '');
  } catch {
    slug = '\u0000';
  }
  const page = own(manifest.pages, slug);

  // URL を変えたページは、旧URLから今のURLへ恒久的に転送する
  // 転送先は同じ言語のページだけ（/ko/旧URL → /ko/新URL。公開しない言語・別の言語のページへは転送しない）
  // 以前の書き手の値（言語なし・旧URLの先頭が言語のコード）は、その転送と転送先のページの記録で言語を確かめる。確かめられなければ 404
  const movedTo = page ? undefined : own(manifest.redirects, slug);
  if (movedTo) {
    const evidence = needsRedirectEvidence(manifest, slug, movedTo)
      ? await redirectEvidenceFor(deps, entry, pub.id, slug, movedTo)
      : undefined;
    const target = redirectTarget(manifest, slug, movedTo, evidence);
    if (target !== null) {
      return new Response(null, {
        status: 301,
        headers: {
          location: `${origin}${target ? `/${target}` : '/'}${search}`,
          'cache-control': 'public, max-age=300',
          ...securityHeaders(https),
        },
      });
    }
  }

  const file = page ?? own(manifest.notFoundIn ?? {}, slug.split('/')[0]!) ?? manifest.notFound;
  const ga4 = page ? ga4MeasurementId(entry.extensions, entry.analytics) : null;
  const measure = page ? measureTag(entry.analytics, { ga4 }) : '';
  // 拡張のブロック（M07）。導入・停止・設定・署名の日が変わったら ETag も変える
  const nowMs = deps.now();
  const hasBlocks =
    !!page &&
    Object.values(manifest.extensionBlocks ?? {}).some(
      (b) => b.pageSlug === (page.baseSlug ?? slug),
    );
  const plan = hasBlocks
    ? planExtensionBlocks({
        blocks: manifest.extensionBlocks,
        pageSlug: page?.baseSlug ?? slug,
        extensions: entry.extensions,
        secretOf: entry.secretOf,
      })
    : [];
  const extKey =
    hasBlocks || ga4
      ? extensionStateKey(entry.extensions, hasBlocks ? signingDay(nowMs) : 0, ga4)
      : '';
  // The badge comes and goes with the plan, so it is part of the ETag too
  const badge = entry.badge ? madeWithBadge(getConfig().APP_BASE_URL) : null;
  const badgeKey = badge ? `:${badge.style}${badge.link}` : '';
  const etag = `"${file.etag.slice(0, 24)}-${shortHash(`${origin}:${measure}:${extKey}${badgeKey}:${POLICY_VERSION}`)}"`;
  const headers: Record<string, string> = {
    'content-type': 'text/html; charset=utf-8',
    // 公開・復元をすぐ反映するため、毎回 ETag で確認してもらう（変わっていなければ 304）
    'cache-control': 'public, max-age=0, must-revalidate',
    etag,
    'permissions-policy': SITE_PERMISSIONS_POLICY,
    'x-voxigon-publication': String(pub.number),
    ...securityHeaders(https),
  };
  const status = page ? 200 : 404;
  const { policies } = state();
  const unchanged = !!page && req.headers.get('if-none-match') === etag;
  const known = unchanged ? policies.get(etag) : undefined;
  if (known) {
    headers['content-security-policy'] = known;
    return new Response(null, { status: 304, headers });
  }
  const body = await readFile(deps, file);
  if (!body) {
    // The browser has the page and keeps the policy it has stored with it
    if (unchanged) return new Response(null, { status: 304, headers });
    log.error('serve.file_missing', { key: file.key, publication: pub.id });
    return notice(req, 'unavailable');
  }
  // 構造化データ・og:image の絶対URLを、配信したホスト名にそろえる
  let html = body.toString('utf8').split(ORIGIN_MARK).join(origin);
  if (page) {
    const url = `${origin}${slug ? `/${slug}` : '/'}`;
    html = html.replace(
      HEAD_MARK,
      `${HEAD_MARK}<link rel="canonical" href="${escapeHtml(url)}"><meta property="og:url" content="${escapeHtml(url)}">`,
    );
    if (plan.length > 0) {
      const injected = injectExtensionBlocks(html, plan, {
        siteId: entry.siteId,
        nowMs,
        secretOf: entry.secretOf,
      });
      html = injected.html;
      if (injected.live > 0) html = html.replace('</body>', `${extScriptTag()}</body>`);
    }
    if (measure) html = html.replace('</body>', `${measure}</body>`);
  }
  if (badge) html = addBadge(html, badge);
  // After everything that is added to the page while it is served
  const policy = publishedPageCsp(pageFeatures(html), {
    script: !!measure || plan.length > 0,
    ga4: !!ga4,
    frameOrigins: frameOrigins(plan),
  });
  headers['content-security-policy'] = policy;
  if (page) {
    if (policies.size >= MAX_POLICIES) policies.clear();
    policies.set(etag, policy);
  }
  if (unchanged) return new Response(null, { status: 304, headers });
  headers['content-length'] = String(Buffer.byteLength(html));
  return withBody(req, html, { status, headers });
}
