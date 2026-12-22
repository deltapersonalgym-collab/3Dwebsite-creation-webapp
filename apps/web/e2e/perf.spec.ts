import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPage,
  createScene,
  newId,
  type Page as SitePage,
  type Scene,
  type ScenePreset,
} from '@mirai/site-schema';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type CDPSession,
} from '@playwright/test';
import { buildTestGlb } from '../test/glb';
import {
  adminCli,
  apiSignUp,
  ask3d,
  SiteApi,
  uniqueEmail,
  uploadAsset,
  withE2eDb,
} from './helpers';

/**
 * R11 性能・可用性（M10）。E2E_PERF=1 のときだけ動く（`--project perf`）。
 *
 * 1. 代表3サイト（商品回転・スクロール解説・空間展示）の公開トップを、同じモバイル条件で各5回計測する。
 *    条件は Lighthouse のモバイル（devtools の抑制方式）と同じ値：幅412×高さ823・DPR 1.75・
 *    往復の遅延 562.5ms・下り 1,474.56kbps・上り 675kbps・CPU 4倍遅く。毎回新しいブラウザの文脈（キャッシュなし）。
 * 2. 公開閲覧の負荷（仮想の訪問者）と AI の編集を並行に流しながら、同じ計測を各5回行う。
 * 3. 推論の停止（模擬 AI の 500）：AI の依頼は失敗し下書きは変わらない。公開ページと問い合わせは使え、
 *    手動の編集もできる。運営者に知らせのメールが積まれる（M10-a）。
 * 4. 素材の読み込み失敗（3D モデル・画像）：代替画像のまま情報と CTA が使え、レイアウトがずれない。
 *
 * 結果は PERF_OUT（ディレクトリ）に JSON と Markdown で保存する（証跡 docs/evidence/m10/）。
 * 目標（R11）：各サイトの計測中央値で LCP 2.5秒以内、CLS 0.1以下。
 */

const RUNS = Number(process.env.PERF_RUNS ?? 5);
const FIX = fileURLToPath(new URL('./fixtures/perf', import.meta.url));
const VISITOR_IP = '203.0.113.30';

/** Lighthouse のモバイル既定（devtools の抑制方式の値） */
const CONDITIONS = {
  device: { width: 412, height: 823, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true },
  network: {
    latencyMs: 562.5,
    downloadKbps: 1474.56,
    uploadKbps: 675,
  },
  cpuSlowdown: 4,
  cache: '毎回新しいブラウザの文脈（キャッシュ・Cookie なし）',
  wait: '読み込みの完了の後、通信が2秒止まるまで（最大90秒）',
};

interface RunMetrics {
  lcpMs: number;
  lcpElement: string;
  cls: number;
  fcpMs: number;
  ttfbMs: number;
  sceneState: string;
  sceneReadyMs: number | null;
  requests: number;
  transferBytes: number;
  failedRequests: number;
  /** 通信の順番（ms は文書の要求からの経過。各回の1回目だけ記録） */
  waterfall?: {
    file: string;
    type: string;
    priority: string;
    startMs: number;
    endMs: number;
    kb: number;
  }[];
}

interface SiteFixture {
  key: string;
  label: string;
  preset: ScenePreset;
  site: SiteApi;
  url: string;
  host: string;
  contactUrl: string;
}

let request: APIRequestContext;
let orgId = '';
let operatorEmail = '';
const sites: SiteFixture[] = [];
/** AI の編集を並行に流す利用者（別の組織・別のアカウント。AI の依頼は利用者ごとに1時間60件まで） */
interface AiEditor {
  req: APIRequestContext;
  site: SiteApi;
}
let aiEditors: AiEditor[] = [];
const results: Record<string, unknown> = {};

const rand = () => Math.random().toString(36).slice(2, 10);
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const p95 = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] ?? 0;
};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ playwright }, testInfo) => {
  test.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL!;
  request = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.31' },
  });
  const { org } = await apiSignUp(request, '性能の計測（代表3サイト）');
  orgId = org.id;

  // 障害の知らせを受ける運営者（別のアカウント）
  const opReq = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.32' },
  });
  operatorEmail = uniqueEmail('perf-operator');
  await apiSignUp(opReq, '運営（性能の計測）', { email: operatorEmail, plan: 'free' });
  await opReq.dispose();
  adminCli(['operator', 'grant', operatorEmail]);

  const up = (name: string, mimeType: string, buffer: Buffer) =>
    uploadAsset(request, baseURL, orgId, { name, mimeType, buffer });
  const photoA = await up('photo-a.jpg', 'image/jpeg', readFileSync(path.join(FIX, 'photo-a.jpg')));
  const photoB = await up('photo-b.jpg', 'image/jpeg', readFileSync(path.join(FIX, 'photo-b.jpg')));
  // 製品のモデル（約1.3MB・7.4万三角形）と、解説用のモデル（約0.6MB・3.3万三角形）
  const ring = await up(
    'ring-light.glb',
    'model/gltf-binary',
    buildTestGlb({ shape: 'torus', segments: [96, 384], animation: true }),
  );
  const unit = await up(
    'unit.glb',
    'model/gltf-binary',
    buildTestGlb({ shape: 'torus', segments: [64, 256], color: [0.3, 0.5, 0.8] }),
  );
  results.assets = {
    photo: '1200×900 JPEG 約190KB ×2',
    productModel: '約1.3MB（7.4万三角形・アニメーション付き）',
    explainerModel: '約0.6MB（3.3万三角形）',
  };

  const port = new URL(baseURL).port;
  const defs: {
    key: string;
    label: string;
    preset: ScenePreset;
    model: string;
    poster: string;
    heroMedia?: string;
  }[] = [
    {
      key: 'product',
      label: '照明メーカー（商品回転）',
      preset: 'product_turntable',
      model: ring.id,
      poster: photoA.id,
    },
    {
      key: 'explainer',
      label: '設備工事（スクロール解説）',
      preset: 'scroll_explainer',
      model: unit.id,
      poster: photoB.id,
      heroMedia: photoB.id,
    },
    {
      key: 'exhibit',
      label: '家具のショールーム（空間展示）',
      preset: 'spatial_exhibit',
      model: ring.id,
      poster: photoA.id,
    },
  ];
  for (const d of defs) {
    const site = await SiteApi.create(request, orgId, `${d.label} ${rand()}`);
    const draft = (await site.draft()) as Awaited<ReturnType<SiteApi['draft']>> & {
      site: { subdomain: string };
      document: { navigation: { items: unknown[] } };
    };
    await site.edit(representativeOps(draft, d, photoA.id, photoB.id));
    await publishNow(request, site);
    const host = `${draft.site.subdomain}.sites.localhost:${port}`;
    sites.push({
      key: d.key,
      label: d.label,
      preset: d.preset,
      site,
      url: `http://${host}/`,
      host,
      contactUrl: `http://${host}/contact`,
    });
  }
  // AI の編集を並行に流す2人の利用者（それぞれ自分の組織のサイトを編集する）
  aiEditors = [];
  for (const n of [1, 2]) {
    const req = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': `203.0.113.${40 + n}` },
    });
    const { org: aiOrg } = await apiSignUp(req, `AI の編集（並行）${n}`);
    const s = await SiteApi.create(req, aiOrg.id, `AI の編集（並行）${n} ${rand()}`);
    const prod = createPage({ title: '製品', slug: 'product', kind: 'product' });
    await s.edit([
      { op: 'add_page', page: prod },
      {
        op: 'set_scene',
        pageId: prod.id,
        scene: createScene('product_turntable', '製品'),
      },
    ]);
    aiEditors.push({ req, site: s });
  }
});

test.afterAll(async () => {
  await request?.dispose();
  for (const e of aiEditors) await e.req.dispose();
  const out = process.env.PERF_OUT;
  if (!out) return;
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'r11-perf.json'), JSON.stringify(results, null, 2) + '\n');
  writeFileSync(path.join(out, 'r11-perf.md'), markdown());
});

/** 代表サイトの内容：トップに 3D・本文（特長・仕様・写真・質問・CTA）、問い合わせのページ */
function representativeOps(
  draft: Awaited<ReturnType<SiteApi['draft']>> & { document: { navigation: { items: unknown[] } } },
  d: { preset: ScenePreset; model: string; poster: string; heroMedia?: string; label: string },
  photoA: string,
  photoB: string,
) {
  const home = draft.document.pages[0]!;
  const contact: SitePage = {
    ...createPage({ title: 'お問い合わせ', slug: 'contact', kind: 'contact' }),
    sections: [
      {
        id: newId('section'),
        type: 'contact_form',
        props: {
          heading: 'お問い合わせ',
          purpose: 'inquiry',
          fields: [
            { id: newId('field'), name: 'name', label: 'お名前', type: 'text', required: true },
            {
              id: newId('field'),
              name: 'email',
              label: 'メールアドレス',
              type: 'email',
              required: true,
            },
            {
              id: newId('field'),
              name: 'message',
              label: 'お問い合わせ内容',
              type: 'textarea',
              required: true,
            },
          ],
          submitLabel: '送信する',
          successMessage: '送信しました。担当者よりご連絡します。',
        },
      },
    ],
  };
  const toContact = { type: 'page' as const, pageId: contact.id };
  let scene: Scene = {
    ...createScene(d.preset, d.label),
    model: {
      asset: { assetId: d.model },
      animation: { autoplay: d.preset !== 'scroll_explainer' },
    },
    fallbackImage: { assetId: d.poster },
  };
  if (d.preset === 'spatial_exhibit')
    scene = {
      ...scene,
      hotspots: scene.hotspots!.map((h, i) => (i === 1 ? { ...h, target: toContact } : h)),
    };
  const sec = (type: string, props: Record<string, unknown>) => ({
    op: 'add_section',
    pageId: home.id,
    section: { id: newId('section'), type, props },
  });
  const item = (title: string, body: string) => ({ id: newId('item'), title, body });
  return [
    { op: 'add_page', page: contact },
    {
      op: 'set_navigation',
      items: [
        ...draft.document.navigation.items,
        { id: newId('nav'), label: 'お問い合わせ', pageId: contact.id },
      ],
    },
    {
      op: 'update_section',
      pageId: home.id,
      sectionId: home.sections[0]!.id,
      changes: {
        props: {
          eyebrow: '法人向け・全国対応',
          heading: d.label.replace(/（.+）/, ''),
          subheading:
            '現場の課題に合わせて、製品の選定から設置・保守まで一貫して担当します。3D で実物の大きさと仕組みを確かめてから、ご相談いただけます。',
          primaryCta: { label: '無料で相談する', action: toContact },
          secondaryCta: {
            label: '資料を請求',
            action: { type: 'email', address: 'info@example.com' },
          },
          ...(d.heroMedia ? { media: { assetId: d.heroMedia } } : {}),
        },
      },
    },
    { op: 'set_scene', pageId: home.id, scene },
    sec('features', {
      heading: '選ばれる理由',
      items: [
        item('現場の採寸から', '担当者が現地を確認し、設置の条件に合わせてご提案します。'),
        item('短い納期', '標準品は最短3営業日で出荷します。'),
        item('保守まで一貫', '設置後の点検・修理の窓口を一つにまとめます。'),
      ],
    }),
    sec('specs', {
      heading: '主な仕様',
      rows: [
        ['寸法', '幅450mm×奥行120mm×高さ450mm'],
        ['重さ', '2.4kg'],
        ['消費電力', '24W'],
        ['色温度', '3000K〜6500K'],
        ['保証', '3年'],
        ['対応', '全国（離島を除く）'],
      ].map(([label, value]) => ({ id: newId('item'), label, value })),
    }),
    sec('gallery', {
      heading: '導入事例',
      images: [
        { id: newId('item'), asset: { assetId: photoA }, alt: '店舗での設置例' },
        { id: newId('item'), asset: { assetId: photoB }, alt: '事務所での設置例' },
      ],
    }),
    sec('faq', {
      heading: 'よくある質問',
      items: [
        { id: newId('item'), question: '見積もりは無料ですか', answer: '無料です。' },
        { id: newId('item'), question: '設置の日数は', answer: '標準で1日です。' },
      ],
    }),
    sec('cta', {
      heading: 'まずはご相談ください',
      body: '平日9時〜18時に担当者がお返事します。',
      primary: { label: 'お問い合わせ', action: toContact },
    }),
  ];
}

/** 公開を依頼して終わるまで待つ（準備の操作） */
async function publishNow(req: APIRequestContext, site: SiteApi) {
  const base = `/api/v1/orgs/${site.orgId}/sites/${site.siteId}/publications`;
  await site.draft();
  const res = await req.post(base, {
    data: { requestId: `perf_${rand()}`, revisionId: site.head },
  });
  expect(res.status(), await res.text()).toBe(202);
  const id = (await res.json()).publication.id as string;
  await expect
    .poll(
      async () => (await (await req.get(`${base}/${id}`)).json()).publication.status as string,
      { timeout: 60_000 },
    )
    .toBe('succeeded');
}

/** 計測用の値をページに仕込む（LCP の最後の候補、CLS はセッション窓（1秒の間隔・最大5秒）の最大） */
const COLLECTOR = () => {
  const w = window as unknown as { __perf: Record<string, unknown> };
  const p = (w.__perf = {
    lcp: 0,
    lcpEl: '',
    cls: 0,
    fcp: 0,
    sceneState: 'none',
    sceneAt: null as number | null,
  });
  const describe = (el: Element | null) => {
    if (!el) return '';
    const cls = (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).slice(0, 2);
    return `${el.tagName.toLowerCase()}${cls.length ? '.' + cls.join('.') : ''}`;
  };
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as unknown as {
      startTime: number;
      element: Element | null;
      url: string;
    }[]) {
      p.lcp = e.startTime;
      p.lcpEl = describe(e.element) + (e.url ? ` (${e.url.split('/').pop()})` : '');
    }
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  let cur = 0;
  let first = 0;
  let last = 0;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as unknown as {
      startTime: number;
      value: number;
      hadRecentInput: boolean;
    }[]) {
      if (e.hadRecentInput) continue;
      if (cur > 0 && e.startTime - last < 1000 && e.startTime - first < 5000) cur += e.value;
      else {
        cur = e.value;
        first = e.startTime;
      }
      last = e.startTime;
      p.cls = Math.max(p.cls, cur);
    }
  }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.name === 'first-contentful-paint') p.fcp = e.startTime;
  }).observe({ type: 'paint', buffered: true });
  // 3D の枠の状態（ready / fallback になった時刻）
  const watch = () => {
    const el = document.querySelector('.site-scene');
    if (!el) return;
    const read = () => {
      const s = el.getAttribute('data-scene-state') ?? 'none';
      if (s !== p.sceneState) {
        p.sceneState = s;
        if (s === 'ready' || s === 'fallback') p.sceneAt = performance.now();
      }
    };
    read();
    new MutationObserver(read).observe(el, { attributes: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch);
  else watch();
};

async function mobileContext(browser: Browser) {
  const version = browser.version().split('.')[0];
  const context = await browser.newContext({
    viewport: { width: CONDITIONS.device.width, height: CONDITIONS.device.height },
    deviceScaleFactor: CONDITIONS.device.deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
    userAgent: `Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Mobile Safari/537.36`,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
  });
  // The 3D is a part of what is measured, also where the processor has to draw it
  await ask3d(context);
  return context;
}

/** 通信と CPU を抑えて開き、通信が止まるまで待って値を読む */
async function measure(
  browser: Browser,
  url: string,
  opts: { block?: RegExp; shot?: string; waterfall?: boolean } = {},
): Promise<RunMetrics> {
  const ctx: BrowserContext = await mobileContext(browser);
  try {
    await ctx.addInitScript(COLLECTOR);
    if (opts.block) await ctx.route(opts.block, (route) => route.abort('failed'));
    const page = await ctx.newPage();
    const cdp: CDPSession = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: CONDITIONS.network.latencyMs,
      downloadThroughput: (CONDITIONS.network.downloadKbps * 1024) / 8,
      uploadThroughput: (CONDITIONS.network.uploadKbps * 1024) / 8,
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CONDITIONS.cpuSlowdown });
    const inflight = new Set<string>();
    let last = Date.now();
    let requests = 0;
    let bytes = 0;
    let failed = 0;
    let t0 = 0;
    const flow = new Map<
      string,
      { file: string; type: string; priority: string; start: number; end: number; bytes: number }
    >();
    cdp.on('Network.requestWillBeSent', (e) => {
      inflight.add(e.requestId);
      requests += 1;
      last = Date.now();
      if (!t0) t0 = e.timestamp;
      flow.set(e.requestId, {
        file: new URL(e.request.url).pathname
          .replace(/^\/_m\/(a|r)\/(?:[^/]+\/)*/, '/_m/$1/…/')
          .slice(0, 60),
        type: e.type ?? '',
        priority: e.request.initialPriority,
        start: e.timestamp,
        end: 0,
        bytes: 0,
      });
    });
    cdp.on('Network.loadingFinished', (e) => {
      inflight.delete(e.requestId);
      bytes += e.encodedDataLength;
      last = Date.now();
      const f = flow.get(e.requestId);
      if (f) {
        f.end = e.timestamp;
        f.bytes = e.encodedDataLength;
      }
    });
    cdp.on('Network.loadingFailed', (e) => {
      inflight.delete(e.requestId);
      failed += 1;
      last = Date.now();
    });
    const res = await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
    expect(res?.status()).toBe(200);
    const started = Date.now();
    while (Date.now() - started < 90_000) {
      if (inflight.size === 0 && Date.now() - last > 2000) break;
      await page.waitForTimeout(250);
    }
    const p = (await page.evaluate(
      () => (window as unknown as { __perf: Record<string, unknown> }).__perf,
    )) as {
      lcp: number;
      lcpEl: string;
      cls: number;
      fcp: number;
      sceneState: string;
      sceneAt: number | null;
    };
    const ttfb = await page.evaluate(
      () =>
        (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)
          .responseStart,
    );
    // 情報と CTA が使える（3D の状態によらない）
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.getByRole('link', { name: '無料で相談する' })).toBeVisible();
    if (opts.shot && process.env.E2E_SHOTS)
      await page.screenshot({ path: path.join(process.env.E2E_SHOTS, `${opts.shot}.png`) });
    return {
      lcpMs: Math.round(p.lcp),
      lcpElement: p.lcpEl,
      cls: Math.round(p.cls * 10_000) / 10_000,
      fcpMs: Math.round(p.fcp),
      ttfbMs: Math.round(ttfb),
      sceneState: p.sceneState,
      sceneReadyMs: p.sceneAt === null ? null : Math.round(p.sceneAt),
      requests,
      transferBytes: bytes,
      failedRequests: failed,
      ...(opts.waterfall
        ? {
            waterfall: [...flow.values()].map((f) => ({
              file: f.file,
              type: f.type,
              priority: f.priority,
              startMs: Math.round((f.start - t0) * 1000),
              endMs: f.end ? Math.round((f.end - t0) * 1000) : -1,
              kb: Math.round(f.bytes / 1024),
            })),
          }
        : {}),
    };
  } finally {
    await ctx.close();
  }
}

function summarize(runs: RunMetrics[]) {
  return {
    lcpMedianMs: median(runs.map((r) => r.lcpMs)),
    clsMedian: median(runs.map((r) => r.cls)),
    fcpMedianMs: median(runs.map((r) => r.fcpMs)),
    ttfbMedianMs: median(runs.map((r) => r.ttfbMs)),
    sceneReadyMedianMs: median(runs.map((r) => r.sceneReadyMs ?? Number.NaN)),
    transferMedianKB: Math.round(median(runs.map((r) => r.transferBytes)) / 1024),
    lcpElements: [...new Set(runs.map((r) => r.lcpElement))],
    sceneStates: [...new Set(runs.map((r) => r.sceneState))],
  };
}

async function measureAll(browser: Browser, phase: string) {
  const out: Record<string, { runs: RunMetrics[]; summary: ReturnType<typeof summarize> }> = {};
  for (const s of sites) {
    // サーバー側の準備（初回の読み込み）。ブラウザのキャッシュは毎回空なので計測には影響しない
    await httpGet(s.host, '/');
    const runs: RunMetrics[] = [];
    for (let i = 0; i < RUNS; i++)
      runs.push(
        await measure(browser, s.url, {
          shot: i === 0 ? `perf-${phase}-${s.key}` : undefined,
          waterfall: i === 0,
        }),
      );
    out[s.key] = { runs, summary: summarize(runs) };
  }
  return out;
}

function expectTargets(phase: Record<string, { summary: ReturnType<typeof summarize> }>) {
  for (const [key, { summary }] of Object.entries(phase)) {
    expect(summary.lcpMedianMs, `${key} の LCP（中央値）`).toBeLessThanOrEqual(2500);
    expect(summary.clsMedian, `${key} の CLS（中央値）`).toBeLessThanOrEqual(0.1);
  }
}

/** 公開サイトへの直接の GET（負荷の発生用。Host で公開サイトを指定する） */
function httpGet(host: string, pathname: string) {
  const port = Number(host.split(':')[1]);
  return new Promise<{ status: number; ms: number; body: string }>((resolve, reject) => {
    const t0 = performance.now();
    const req = http.get(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        headers: { host, 'x-forwarded-for': VISITOR_IP, 'accept-encoding': 'gzip, br' },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            ms: performance.now() - t0,
            body: res.headers['content-encoding'] ? '' : Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.setTimeout(30_000, () => req.destroy(new Error('timeout')));
  });
}

/** 仮想の訪問者：公開ページの HTML と、その HTML が読む /_m/ のファイルを順に取り続ける */
function startVisitors(n: number) {
  let stop = false;
  const htmlMs: number[] = [];
  const fileMs: number[] = [];
  const errors: string[] = [];
  let pages = 0;
  const loops = Array.from({ length: n }, async (_, i) => {
    while (!stop) {
      const s = sites[(i + pages) % sites.length]!;
      const target = pages % 3 === 2 ? '/contact' : '/';
      try {
        const r = await httpGetPlain(s.host, target);
        htmlMs.push(r.ms);
        if (r.status !== 200) errors.push(`${s.key}${target} ${r.status}`);
        const files = [
          ...new Set([...r.body.matchAll(/(?:src|href)="(\/_m\/[^"]+)"/g)].map((m) => m[1]!)),
        ];
        for (const f of files) {
          const fr = await httpGet(s.host, f);
          fileMs.push(fr.ms);
          if (fr.status !== 200) errors.push(`${s.key}${f} ${fr.status}`);
        }
        pages += 1;
      } catch (e) {
        errors.push(String(e));
      }
    }
  });
  return {
    async stop() {
      stop = true;
      await Promise.all(loops);
      return {
        visitors: n,
        pages,
        htmlP50Ms: Math.round(median(htmlMs)),
        htmlP95Ms: Math.round(p95(htmlMs)),
        files: fileMs.length,
        fileP95Ms: Math.round(p95(fileMs)),
        errors,
      };
    },
  };
}

/** HTML は圧縮なしで受け取り、読むファイルを取り出す */
function httpGetPlain(host: string, pathname: string) {
  const port = Number(host.split(':')[1]);
  return new Promise<{ status: number; ms: number; body: string }>((resolve, reject) => {
    const t0 = performance.now();
    const req = http.get(
      { host: '127.0.0.1', port, path: pathname, headers: { host, 'x-forwarded-for': VISITOR_IP } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            ms: performance.now() - t0,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.setTimeout(30_000, () => req.destroy(new Error('timeout')));
  });
}

interface AiRunRow {
  id: string;
  status: string;
  error?: { code: string } | null;
}

/** AI に編集を依頼し、終わるまで待つ */
async function askAi({ req, site }: AiEditor, instruction: string) {
  await site.draft();
  const t0 = Date.now();
  const res = await req.post(`/api/v1/orgs/${site.orgId}/sites/${site.siteId}/ai/runs`, {
    data: {
      kind: 'edit',
      instruction,
      requestId: `perf_${rand()}${rand()}`,
      baseRevisionId: site.head,
    },
  });
  expect(res.status(), await res.text()).toBe(202);
  const { run } = (await res.json()) as { run: AiRunRow };
  let last: AiRunRow = run;
  await expect
    .poll(
      async () => {
        const r = await req.get(
          `/api/v1/orgs/${site.orgId}/sites/${site.siteId}/ai/runs/${run.id}`,
        );
        last = ((await r.json()) as { run: AiRunRow }).run;
        return ['succeeded', 'failed', 'needs_input', 'refused', 'cancelled'].includes(last.status);
      },
      { timeout: 60_000, intervals: [250] },
    )
    .toBe(true);
  return { run: last, ms: Date.now() - t0 };
}

/** AI の依頼の間隔（利用者が結果を確かめて次を頼むまで） */
const AI_THINK_MS = 5000;

/** AI の編集を流し続ける（2人の利用者が、それぞれ結果を確かめてから次を頼む） */
function startAiEditing() {
  let stop = false;
  const done: { status: string; ms: number }[] = [];
  const instructions = ['回転を半分にして', '回転を倍にして'];
  const loops = aiEditors.map(async (e, i) => {
    let k = i;
    while (!stop) {
      try {
        const { run, ms } = await askAi(e, instructions[k++ % 2]!);
        done.push({ status: run.status, ms });
      } catch (err) {
        done.push({ status: `error: ${String(err).slice(0, 200)}`, ms: 0 });
      }
      for (let t = 0; t < AI_THINK_MS && !stop; t += 250) await sleep(250);
    }
  });
  return {
    async stop() {
      stop = true;
      await Promise.all(loops);
      return {
        editors: aiEditors.length,
        thinkMs: AI_THINK_MS,
        runs: done.length,
        succeeded: done.filter((d) => d.status === 'succeeded').length,
        statuses: [...new Set(done.map((d) => d.status))],
        medianMs: Math.round(median(done.filter((d) => d.ms > 0).map((d) => d.ms))),
        p95Ms: Math.round(p95(done.filter((d) => d.ms > 0).map((d) => d.ms))),
      };
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('代表3サイトをモバイル条件で各5回計測する（LCP・CLS の中央値）', async ({ browser }) => {
  test.setTimeout(30 * 60_000);
  results.conditions = {
    ...CONDITIONS,
    runs: RUNS,
    browser: `Chromium ${browser.version()}`,
    server:
      'pnpm build の本番ビルド（Next standalone・ワーカー）を手元で起動。TLS・CDN なし（遅延は上の抑制で付ける）',
    commit: gitHead(),
    measuredAt: new Date().toISOString(),
  };
  const phase = await measureAll(browser, 'base');
  results.base = phase;
  for (const [k, v] of Object.entries(phase)) {
    report(k, JSON.stringify(v.summary));
    report(k, JSON.stringify(v.runs[0]?.waterfall));
  }
  expectTargets(phase);
});

test('公開閲覧と AI の編集を並行に流しても、目標の範囲で表示できる', async ({ browser }) => {
  test.setTimeout(30 * 60_000);
  const visitors = startVisitors(8);
  const ai = startAiEditing();
  let phase: Awaited<ReturnType<typeof measureAll>>;
  try {
    phase = await measureAll(browser, 'load');
  } finally {
    results.load = {
      visitors: await visitors.stop(),
      ai: await ai.stop(),
    };
  }
  results.loadMeasure = phase;
  for (const [k, v] of Object.entries(phase)) report(k, JSON.stringify(v.summary));
  report(JSON.stringify(results.load));
  const load = results.load as {
    visitors: { errors: string[]; pages: number };
    ai: { runs: number; succeeded: number };
  };
  expect(load.visitors.errors).toEqual([]);
  expect(load.visitors.pages).toBeGreaterThan(50);
  expect(load.ai.runs).toBeGreaterThan(3);
  expect(load.ai.succeeded).toBe(load.ai.runs);
  expectTargets(phase);
});

test('推論の停止中も、公開ページ・問い合わせ・手動の編集が使え、運営者に知らせが届く', async ({
  browser,
}) => {
  test.setTimeout(5 * 60_000);
  const startedAt = new Date();
  const target = aiEditors[0]!.site;
  const before = (await target.draft()).revision.id;
  // 模擬 AI が 500 を返し続ける（推論サーバーの停止）。再試行の上限（3回）まで失敗する
  const failures = await Promise.all(
    aiEditors.map((e) => askAi(e, '[[sim:http_500]] 回転を半分にして')),
  );
  for (const f of failures) {
    expect(f.run.status).toBe('failed');
    expect(f.run.error?.code).toBe('ai_unavailable');
  }
  // 下書きは変わらない。手動の編集はできる
  expect((await target.draft()).revision.id).toBe(before);
  const draft = await target.draft();
  await target.edit([
    {
      op: 'update_section',
      pageId: draft.document.pages[0]!.id,
      sectionId: draft.document.pages[0]!.sections[0]!.id,
      changes: { props: { heading: '手動で直した見出し' } },
    },
  ]);

  // 公開ページ（3サイト）と問い合わせ
  const outage: Record<string, unknown> = {};
  for (const s of sites) {
    const r = await httpGetPlain(s.host, '/');
    expect(r.status, s.key).toBe(200);
    outage[s.key] = { status: r.status, ms: Math.round(r.ms) };
  }
  const ctx = await browser.newContext({
    locale: 'ja-JP',
    extraHTTPHeaders: { 'x-forwarded-for': VISITOR_IP },
  });
  const v = await ctx.newPage();
  const s = sites[0]!;
  await expect
    .poll(
      async () => {
        await v.goto(s.contactUrl);
        return v.getByRole('button', { name: '送信する' }).isEnabled();
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  const visitorEmail = `visitor-${rand()}@example.com`;
  await v.getByLabel(/お名前/).fill('停止中 太郎');
  await v.getByLabel(/メールアドレス/).fill(visitorEmail);
  await v.getByLabel(/お問い合わせ内容/).fill('推論の停止中に送った問い合わせです。');
  await v.getByRole('button', { name: '送信する' }).click();
  await expect(v.getByRole('heading', { name: '送信しました' })).toBeVisible();
  await ctx.close();
  const stored = await withE2eDb(
    async (c) =>
      (
        await c.query(
          `select count(*)::int as n from form_submissions where site_id = $1 and created_at >= $2`,
          [s.site.siteId, startedAt],
        )
      ).rows[0].n as number,
  );
  expect(stored).toBe(1);

  // 運営者への知らせ：ログとメール（種類ごとに1時間に1件。2件の失敗で1通）
  await expect
    .poll(
      () =>
        withE2eDb(
          async (c) =>
            (
              await c.query(
                `select count(*)::int as n from email_outbox where to_address = $1 and kind = 'ops.ai.unavailable' and created_at >= $2`,
                [operatorEmail, startedAt],
              )
            ).rows[0].n as number,
        ),
      { timeout: 30_000 },
    )
    .toBe(1);
  const mail = await withE2eDb(
    async (c) =>
      (
        await c.query(
          `select subject, body_text from email_outbox where to_address = $1 and kind = 'ops.ai.unavailable' order by created_at desc limit 1`,
          [operatorEmail],
        )
      ).rows[0] as { subject: string; body_text: string },
  );
  expect(mail.subject).toContain('推論サーバーに接続できず');
  expect(mail.body_text).toContain('公開サイト・問い合わせの受付は影響を受けません');
  results.aiOutage = {
    aiRuns: failures.map((f) => ({ status: f.run.status, code: f.run.error?.code, ms: f.ms })),
    publicPages: outage,
    formStored: stored,
    manualEdit: '保存できた',
    operatorMail: { subject: mail.subject, count: 1 },
  };
});

test('素材の読み込みに失敗しても、代替の表示で情報と CTA が使え、レイアウトがずれない', async ({
  browser,
}) => {
  test.setTimeout(15 * 60_000);
  const out: Record<string, unknown> = {};
  for (const s of sites) {
    // 3D モデルが読めない（GLB の取得の失敗）
    const glb = await measure(browser, s.url, {
      block: /\/_m\/a\/.+\.glb(\?|$)/,
      shot: `perf-glb-fail-${s.key}`,
    });
    expect(glb.sceneState, s.key).toBe('fallback');
    expect(glb.cls, s.key).toBeLessThanOrEqual(0.1);
    // 画像も 3D も読めない（素材の配信がすべて失敗）
    const all = await measure(browser, s.url, {
      block: /\/_m\/a\//,
      shot: `perf-asset-fail-${s.key}`,
    });
    expect(all.cls, s.key).toBeLessThanOrEqual(0.1);
    out[s.key] = { glbFailed: glb, allAssetsFailed: all };
  }
  results.assetFailure = out;
});

/** 途中の結果を標準出力に出す（実行の記録に残す） */
function report(...parts: unknown[]) {
  process.stdout.write(
    `${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`,
  );
}

function gitHead() {
  try {
    const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
    // 計測した版を正しく残す（コミットしていない変更があれば、そう書く。証跡の出力先 docs/ は除く）
    const dirty = execFileSync(
      'git',
      ['status', '--porcelain', '--untracked-files=no', '--', ':/', ':(exclude,top)docs'],
      { encoding: 'utf8' },
    ).trim();
    return dirty ? `${head}+作業中の変更` : head;
  } catch {
    return 'unknown';
  }
}

function markdown() {
  const lines: string[] = ['# R11 性能の計測結果', ''];
  const c = results.conditions as Record<string, unknown> | undefined;
  if (c) lines.push('```json', JSON.stringify(c, null, 2), '```', '');
  const table = (title: string, phase: unknown) => {
    if (!phase) return;
    lines.push(`## ${title}`, '');
    lines.push(
      '| サイト | LCP 中央値 | CLS 中央値 | FCP 中央値 | TTFB 中央値 | 3D 表示まで（中央値） | 転送量（中央値） | LCP の要素 | 各回の LCP（ms） | 各回の CLS |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const s of sites) {
      const p = (
        phase as Record<string, { runs: RunMetrics[]; summary: ReturnType<typeof summarize> }>
      )[s.key];
      if (!p) continue;
      const m = p.summary;
      lines.push(
        `| ${s.label} | ${m.lcpMedianMs}ms | ${m.clsMedian} | ${m.fcpMedianMs}ms | ${m.ttfbMedianMs}ms | ${
          Number.isNaN(m.sceneReadyMedianMs) ? '—' : `${m.sceneReadyMedianMs}ms`
        }（${m.sceneStates.join('/')}） | ${m.transferMedianKB}KB | ${m.lcpElements.join('、')} | ${p.runs
          .map((r) => r.lcpMs)
          .join(' / ')} | ${p.runs.map((r) => r.cls).join(' / ')} |`,
      );
    }
    lines.push('');
  };
  table('1. 単独（各5回）', results.base);
  table('2. 公開閲覧と AI の編集を並行（各5回）', results.loadMeasure);
  if (results.load)
    lines.push('並行の負荷：', '```json', JSON.stringify(results.load, null, 2), '```', '');
  if (results.aiOutage)
    lines.push(
      '## 3. 推論の停止',
      '',
      '```json',
      JSON.stringify(results.aiOutage, null, 2),
      '```',
      '',
    );
  if (results.assetFailure) {
    lines.push('## 4. 素材の読み込みの失敗', '');
    lines.push(
      '| サイト | 失敗させたもの | 3D の状態 | LCP | CLS | 失敗した通信 |',
      '| --- | --- | --- | --- | --- | --- |',
    );
    for (const s of sites) {
      const a = (
        results.assetFailure as Record<
          string,
          { glbFailed: RunMetrics; allAssetsFailed: RunMetrics }
        >
      )[s.key];
      if (!a) continue;
      for (const [label, r] of [
        ['3D モデル', a.glbFailed],
        ['素材すべて', a.allAssetsFailed],
      ] as const)
        lines.push(
          `| ${s.label} | ${label} | ${r.sceneState} | ${r.lcpMs}ms | ${r.cls} | ${r.failedRequests} |`,
        );
    }
    lines.push('');
  }
  return lines.join('\n');
}
