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
import type { SiteLang } from '@mirai/site-schema';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { readTextLimited } from '../body-limit';
import type { Database } from '../db/client';
import type { AnalyticsMode, PublicationManifest } from '../db/schema';
import { withOrg } from '../db/tenant';
import { log } from '../log';
import { own } from '../own';

/** 端末に保存する同意の選択のキー */
export const CONSENT_KEY = 'voxigon-measure-consent';

/** What visitors are asked, in the language of the page they are on */
export const CONSENT_TEXTS = {
  ja: {
    title: '閲覧の集計について',
    ask: 'サイトの改善のため、見たページと参照元を匿名で集計してもよいですか。Cookieは使わず、あなたを識別する情報は保存しません。',
    askGoogle:
      'サイトの改善のため、見たページと参照元を集計してもよいですか。同意すると、Cookieを使わない匿名の集計に加えて、Google アナリティクスでも計測します（GoogleのCookieを使います）。',
    agree: '同意する',
    decline: '同意しない',
    again: '閲覧の集計の設定',
  },
  en: {
    title: 'Visit statistics',
    ask: 'May we count which pages you view and where you came from, to improve this site? The numbers are anonymous. We use no cookies and store nothing that identifies you.',
    askGoogle:
      'May we count which pages you view and where you came from, to improve this site? If you agree, Google Analytics measures your visit too, using Google cookies.',
    agree: 'Agree',
    decline: 'Decline',
    again: 'Visit statistics settings',
  },
  ko: {
    title: '방문 집계 안내',
    ask: '사이트 개선을 위해 방문한 페이지와 유입 경로를 익명으로 집계해도 될까요? 쿠키는 사용하지 않으며, 방문자를 식별하는 정보는 저장하지 않습니다.',
    askGoogle:
      '사이트 개선을 위해 방문한 페이지와 유입 경로를 집계해도 될까요? 동의하시면 쿠키를 쓰지 않는 익명 집계와 함께 Google 애널리틱스로도 측정합니다(Google 쿠키를 사용합니다).',
    agree: '동의',
    decline: '거부',
    again: '방문 집계 설정',
  },
} satisfies Record<SiteLang, Record<string, string>>;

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
    if (!ga4 || optedOut() || window.__voxigonGa4) return;
    window.__voxigonGa4 = true;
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

  var TEXTS = ${JSON.stringify(CONSENT_TEXTS)};
  var t = TEXTS[document.documentElement.lang] || TEXTS.ja;
  var bar = null;
  var again = null;
  // The notice takes the colors and the corners of the site. Its typeface is the one of the device, because the
  // files of the site's typefaces only have the letters of the page
  function look() {
    var root = document.querySelector('.site-root');
    var c = root && getComputedStyle(root);
    return {
      bg: (c && c.getPropertyValue('--site-bg').trim()) || '#fff',
      ink: (c && c.getPropertyValue('--site-text').trim()) || '#1c1f23',
      r: Math.min(parseFloat((c && c.getPropertyValue('--site-radius')) || '8') || 0, 22)
    };
  }
  function ask(byHand) {
    if (bar || optedOut()) return;
    var l = look();
    bar = document.createElement('div');
    bar.className = 'voxigon-consent';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', t.title);
    bar.style.cssText = 'position:fixed;left:16px;right:16px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:2147483000;box-sizing:border-box;max-width:440px;padding:20px;background:' + l.bg + ';color:' + l.ink + ';border:1px solid color-mix(in srgb,' + l.ink + ' 24%,' + l.bg + ');border-radius:' + Math.min(l.r, 16) + 'px;box-shadow:0 12px 40px rgba(0,0,0,.28);font:14px/1.75 system-ui,sans-serif';
    var p = document.createElement('p');
    p.style.margin = '0 0 16px';
    p.textContent = ga4 ? t.askGoogle : t.ask;
    bar.appendChild(p);
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px';
    // Both answers look the same: neither is the one to press
    [[t.agree, 'granted'], [t.decline, 'denied']].forEach(function (b) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = b[0];
      btn.setAttribute('data-consent', b[1]);
      btn.style.cssText = 'flex:1 1 0;min-height:44px;padding:0 16px;background:none;color:inherit;border:1px solid color-mix(in srgb,' + l.ink + ' 48%,' + l.bg + ');border-radius:' + l.r + 'px;font:600 14px/1.4 system-ui,sans-serif;cursor:pointer';
      btn.addEventListener('click', function () {
        store(b[1]);
        bar.remove();
        bar = null;
        if (byHand && again) again.focus();
        if (b[1] === 'granted') { send(); loadGa4(); }
      });
      row.appendChild(btn);
    });
    bar.appendChild(row);
    document.body.appendChild(bar);
    if (byHand) row.firstChild.focus();
  }
  // 選び直せるように、フッターに入口を置く
  var foot = document.querySelector('.site-footer .site-container') || document.querySelector('.site-footer');
  if (foot) {
    again = document.createElement('button');
    again.type = 'button';
    again.className = 'voxigon-consent-change';
    again.textContent = t.again;
    again.style.cssText = 'min-height:44px;background:none;border:0;padding:0;font:13px/1.5 system-ui,sans-serif;color:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer';
    again.addEventListener('click', function () { ask(true); });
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
  direct: '直接（ブックマーク・URLの入力など）',
  search: '検索エンジン',
  social: 'SNS',
  ai: 'AIアシスタント',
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
  let data: { p?: unknown; r?: unknown; u?: unknown; w?: unknown; c?: unknown };
  try {
    data = JSON.parse(await readTextLimited(req, MAX_BODY)) as typeof data;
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
