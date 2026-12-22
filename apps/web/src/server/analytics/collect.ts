/**
 * 公開サイトの閲覧の集計（M06）。Cookie・訪問者の識別子・IP アドレス・ブラウザーの情報は保存せず、
 * 日・ページ・流入元の分類・端末の種類ごとの件数だけを数える。
 *
 * - 計測の方式はサイトの設定（analytics_settings.mode）に従う。off なら何も差し込まない
 * - consent_required は訪問者が「同意する」を選んだあとだけ送る（選択は端末の localStorage に保存）
 * - Global Privacy Control・Do Not Track があれば、スクリプトもサーバーも数えない
 * - スクリプトは配信時に差し込む（設定の変更に再公開は要らない）
 * - 公式の拡張「Google アナリティクス 4」が有効なら、同意した訪問者にだけ GA4 のタグを読み込む（M07）。
 *   GA4 は Cookie を使うため、同意の文言を変え、Cookie なしの集計だけに同意した選択とは別に保存する
 */
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import type { AnalyticsMode, PublicationManifest } from '../db/schema';
import { withOrg } from '../db/tenant';
import { log } from '../log';
import { own } from '../own';

/** 端末に保存する同意の選択のキー */
export const CONSENT_KEY = 'mirai-measure-consent';

/** 計測スクリプト（公開ページの CSP に合わせ、インラインにせず同じホストのファイルとして配る） */
export const MEASURE_SCRIPT = `(function () {
  'use strict';
  var s = document.currentScript;
  var mode = s && s.getAttribute('data-mode');
  if (mode !== 'anonymous' && mode !== 'consent_required') return;
  var ga4 = mode === 'consent_required' && s.getAttribute('data-ga4');
  if (ga4 && !/^G-[A-Z0-9]{4,16}$/.test(ga4)) ga4 = '';
  var n = navigator;
  var KEY = '${CONSENT_KEY}' + (ga4 ? '.ga4' : '');
  function optedOut() {
    return n.globalPrivacyControl === true || n.doNotTrack === '1' || window.doNotTrack === '1';
  }
  function stored() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function store(v) {
    try { localStorage.setItem(KEY, v); } catch (e) {}
  }
  function send() {
    if (optedOut()) return;
    var ref = '';
    try {
      if (document.referrer) {
        var u = new URL(document.referrer);
        ref = u.host === location.host ? '(self)' : u.host;
      }
    } catch (e) {}
    var utm = '';
    try { utm = new URLSearchParams(location.search).get('utm_source') || ''; } catch (e) {}
    var body = JSON.stringify({
      p: location.pathname, r: ref, u: utm.slice(0, 60),
      w: window.innerWidth || 0, c: mode === 'consent_required' ? 1 : 0
    });
    try {
      if (n.sendBeacon && n.sendBeacon('/_m/e', new Blob([body], { type: 'text/plain' }))) return;
    } catch (e) {}
    try { fetch('/_m/e', { method: 'POST', body: body, keepalive: true, headers: { 'content-type': 'text/plain' } }); } catch (e) {}
  }
  function loadGa4() {
    if (!ga4 || optedOut() || window.__miraiGa4) return;
    window.__miraiGa4 = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', ga4);
    var g = document.createElement('script');
    g.async = true;
    g.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ga4);
    document.head.appendChild(g);
  }
  if (mode === 'anonymous') { send(); return; }

  var bar = null;
  function close() { if (bar) { bar.remove(); bar = null; } }
  function ask() {
    if (bar || optedOut()) return;
    bar = document.createElement('div');
    bar.className = 'mirai-consent';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', '閲覧の集計について');
    bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483000;max-width:640px;margin:0 auto;padding:12px 16px;background:#fff;color:#1c1f23;border:1px solid #c9ced6;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.15);font:14px/1.7 system-ui,sans-serif';
    var p = document.createElement('p');
    p.style.margin = '0 0 8px';
    p.textContent = ga4
      ? 'サイトの改善のため、見たページと参照元を集計してもよいですか？ 同意すると、このサイトの匿名の集計（Cookie なし）に加えて、Google アナリティクス（Google の Cookie を使います）でも計測します。'
      : 'サイトの改善のため、見たページと参照元を匿名で集計してもよいですか？ Cookie は使わず、あなたを識別する情報は保存しません。';
    bar.appendChild(p);
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
    [['同意する', 'granted'], ['同意しない', 'denied']].forEach(function (b, i) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = b[0];
      btn.setAttribute('data-consent', b[1]);
      btn.style.cssText = 'min-height:44px;padding:0 16px;border-radius:6px;font:inherit;cursor:pointer;border:1px solid #1c1f23;' + (i === 0 ? 'background:#1c1f23;color:#fff' : 'background:#fff;color:#1c1f23');
      btn.addEventListener('click', function () {
        store(b[1]);
        close();
        if (b[1] === 'granted') { send(); loadGa4(); }
      });
      row.appendChild(btn);
    });
    bar.appendChild(row);
    document.body.appendChild(bar);
  }
  // 選び直せるように、フッターに入口を置く
  var foot = document.querySelector('.site-footer .site-container') || document.querySelector('.site-footer');
  if (foot) {
    var again = document.createElement('button');
    again.type = 'button';
    again.className = 'mirai-consent-change';
    again.textContent = '閲覧の集計の設定';
    again.style.cssText = 'background:none;border:0;padding:0;font:inherit;font-size:.85em;color:inherit;text-decoration:underline;cursor:pointer';
    again.addEventListener('click', ask);
    foot.appendChild(again);
  }
  var v = stored();
  if (v === 'granted') { send(); loadGa4(); }
  else if (v !== 'denied') ask();
})();
`;

const SCRIPT_HASH = createHash('sha256').update(MEASURE_SCRIPT).digest('hex').slice(0, 12);
export const MEASURE_SCRIPT_PATH = `/_m/m-${SCRIPT_HASH}.js`;

/** 公開ページに差し込むタグ（off なら空）。ga4 は同意してから読み込む方式のときだけ付ける */
export function measureTag(mode: AnalyticsMode, opts: { ga4?: string | null } = {}): string {
  if (mode === 'off') return '';
  const ga4 =
    mode === 'consent_required' && opts.ga4 && /^G-[A-Z0-9]{4,16}$/.test(opts.ga4)
      ? ` data-ga4="${opts.ga4}"`
      : '';
  return `<script src="${MEASURE_SCRIPT_PATH}" data-mode="${mode}"${ga4} defer></script>`;
}

/** GA4 を読み込むページの CSP に加える送り先（Google のタグの案内に従う） */
export const GA4_CSP = {
  script: ['https://*.googletagmanager.com'],
  img: ['https://*.google-analytics.com', 'https://*.googletagmanager.com'],
  connect: [
    'https://*.google-analytics.com',
    'https://*.analytics.google.com',
    'https://*.googletagmanager.com',
  ],
};

export type SourceKind =
  | 'direct'
  | 'search'
  | 'social'
  | 'ai'
  | 'referral'
  | 'campaign'
  | 'internal';

export const SOURCE_LABELS: Record<SourceKind, string> = {
  direct: '直接（ブックマーク・URL の入力など）',
  search: '検索エンジン',
  social: 'SNS',
  ai: 'AI アシスタント',
  referral: 'ほかのサイトのリンク',
  campaign: '広告・メールなど（utm_source）',
  internal: 'サイト内の移動',
};

const AI_HOSTS = [
  'chatgpt.com',
  'chat.openai.com',
  'perplexity.ai',
  'gemini.google.com',
  'copilot.microsoft.com',
  'claude.ai',
];
const SEARCH = [
  /(^|\.)google\.[a-z.]{2,6}$/,
  /(^|\.)bing\.com$/,
  /(^|\.)yahoo\.co\.jp$/,
  /(^|\.)search\.yahoo\.com$/,
  /(^|\.)duckduckgo\.com$/,
  /(^|\.)baidu\.com$/,
  /(^|\.)yandex\.[a-z]{2,4}$/,
  /(^|\.)naver\.com$/,
  /(^|\.)ecosia\.org$/,
];
const SOCIAL = [
  /^t\.co$/,
  /(^|\.)x\.com$/,
  /(^|\.)twitter\.com$/,
  /(^|\.)facebook\.com$/,
  /(^|\.)instagram\.com$/,
  /(^|\.)linkedin\.com$/,
  /^lnkd\.in$/,
  /(^|\.)line\.me$/,
  /(^|\.)youtube\.com$/,
  /(^|\.)tiktok\.com$/,
  /(^|\.)threads\.net$/,
  /(^|\.)note\.com$/,
  /(^|\.)pinterest\.[a-z.]+$/,
];

const matches = (host: string, list: (string | RegExp)[]) =>
  list.some((x) => (typeof x === 'string' ? host === x || host.endsWith(`.${x}`) : x.test(host)));

/**
 * 流入元を分類する。参照元はホスト名だけを残す（パス・検索語は持たない）。
 * @param ref スクリプトが送った参照元のホスト名（'(self)' はサイト内、空は直接）
 */
export function classifySource(
  ref: string,
  utmSource: string,
): { source: SourceKind; refHost: string } {
  if (ref === '(self)') return { source: 'internal', refHost: '' };
  const utm = utmSource
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 60);
  if (utm) return { source: 'campaign', refHost: utm };
  const host = ref
    .toLowerCase()
    .replace(/:\d+$/, '')
    .replace(/^www\./, '');
  if (!host || !/^[a-z0-9.-]{1,253}$/.test(host)) return { source: 'direct', refHost: '' };
  if (matches(host, AI_HOSTS)) return { source: 'ai', refHost: host };
  if (matches(host, SEARCH)) return { source: 'search', refHost: host };
  if (matches(host, SOCIAL)) return { source: 'social', refHost: host };
  return { source: 'referral', refHost: host };
}

const BOT_UA = /bot|crawler|spider|slurp|lighthouse|facebookexternalhit|preview|monitor/i;
const MAX_BODY = 2048;

// 1つの訪問元からの大量の送信を止める（プロセスごとの簡易な上限。保存はしない）
const WINDOW_MS = 60_000;
const PER_WINDOW = 120;
const MAX_KEYS = 50_000;
const buckets = new Map<string, { n: number; reset: number }>();
function allow(key: string, now: number): boolean {
  const b = buckets.get(key);
  if (!b || b.reset <= now) {
    if (buckets.size >= MAX_KEYS) {
      for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
      if (buckets.size >= MAX_KEYS) buckets.clear();
    }
    buckets.set(key, { n: 1, reset: now + WINDOW_MS });
    return true;
  }
  b.n += 1;
  return b.n <= PER_WINDOW;
}
export function resetCollectLimitsForTests() {
  buckets.clear();
}

export interface CollectSite {
  siteId: string;
  orgId: string;
  mode: AnalyticsMode;
}

const NO_CONTENT = () =>
  new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

/** POST /_m/e：閲覧を1件数える。受け付けない送信も 204 で返す（理由は返さない） */
export async function handleCollect(
  req: Request,
  site: CollectSite,
  manifest: PublicationManifest,
  db: Database,
  clientIp: string,
): Promise<Response> {
  if (req.method !== 'POST')
    return new Response('Method Not Allowed', { status: 405, headers: { allow: 'POST' } });
  if (site.mode === 'off') return NO_CONTENT();
  if (req.headers.get('sec-gpc') === '1' || req.headers.get('dnt') === '1') return NO_CONTENT();
  if (BOT_UA.test(req.headers.get('user-agent') ?? '')) return NO_CONTENT();
  if (Number(req.headers.get('content-length') ?? '0') > MAX_BODY) return NO_CONTENT();
  const text = await req.text();
  if (text.length > MAX_BODY) return NO_CONTENT();
  let data: { p?: unknown; r?: unknown; u?: unknown; w?: unknown; c?: unknown };
  try {
    data = JSON.parse(text) as typeof data;
  } catch {
    return NO_CONTENT();
  }
  if (!data || typeof data !== 'object' || typeof data.p !== 'string') return NO_CONTENT();
  // 同意が必要な設定では、同意後の送信（c=1）だけを数える
  if (site.mode === 'consent_required' && data.c !== 1) return NO_CONTENT();

  let slug: string;
  try {
    slug = decodeURIComponent(data.p).replace(/^\/+|\/+$/g, '');
  } catch {
    return NO_CONTENT();
  }
  // 公開版にあるページだけを数える（任意の文字列を記録しない）
  if (!own(manifest.pages, slug)) return NO_CONTENT();
  const ipKey = createHash('sha256')
    .update(`${site.siteId}:${clientIp}`)
    .digest('hex')
    .slice(0, 16);
  if (!allow(ipKey, Date.now())) return NO_CONTENT();

  const { source, refHost } = classifySource(
    typeof data.r === 'string' ? data.r : '',
    typeof data.u === 'string' ? data.u : '',
  );
  const w = typeof data.w === 'number' ? data.w : 0;
  const device = w <= 0 ? 'unknown' : w < 768 ? 'mobile' : 'desktop';
  const entrance = source === 'internal' ? 0 : 1;
  const path = slug ? `/${slug}` : '/';
  try {
    await withOrg(db, site.orgId, (tx) =>
      tx.execute(sql`
        insert into site_analytics_daily
          (org_id, site_id, day, path, source, ref_host, device, pageviews, entrances)
        values (${site.orgId}::uuid, ${site.siteId}::uuid, (now() at time zone 'Asia/Tokyo')::date,
                ${path}, ${source}, ${refHost}, ${device}, 1, ${entrance})
        on conflict (site_id, day, path, source, ref_host, device) do update
          set pageviews = site_analytics_daily.pageviews + 1,
              entrances = site_analytics_daily.entrances + excluded.entrances
      `),
    );
  } catch (err) {
    log.warn('analytics.collect_failed', { siteId: site.siteId, error: String(err) });
  }
  return NO_CONTENT();
}
