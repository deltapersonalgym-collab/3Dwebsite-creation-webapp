import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  defaultLang,
  localizeDocument,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { renderPublishedPage, RENDERER_VERSION } from '../../publish/render';
import { loadRuntimeBundle, type RuntimeBundle } from '../../publish/runtime';
import type { RenderIssue, Reviewer } from './render-review';

/**
 * 公開ページと同じ描画（renderPublishedPage と公開版の実行ファイル）を、手元の HTTP の口とブラウザ（Chromium）で
 * 開き、表示の欠陥を測る。評価・見本の撮影・描画の確認（AI_RENDER_REVIEW）で使う。素材のファイルは使わない
 * （3D は形の仮置き）。ブラウザは @playwright/test のもの（本番のワーカーの像に入れるのは P2）
 */
export const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
} as const;

/** 欠陥の目安（行数・文字のコントラスト比） */
const LIMITS = { headingLines: 3, ctaLines: 1, ctaContrast: 4.5 } as const;

type Browser = import('@playwright/test').Browser;
type BrowserContext = import('@playwright/test').BrowserContext;

interface Measured {
  overflow: number;
  overflowSection: string | null;
  hero: {
    sectionId: string;
    headingLines: number;
    ctaLines: number;
    ctaBottom: number | null;
    ctaContrast: number | null;
  } | null;
  hasScene: boolean;
  canvas: boolean;
  innerHeight: number;
}

/**
 * ページの中で測る処理（文字列で渡す。tsx・esbuild が関数に足す補助の名前がブラウザにないため）。
 * 行数は文字の範囲の矩形の上端の数で数える
 */
const MEASURE_SCRIPT = `(() => {
  const lines = (el) => {
    if (!el) return 0;
    const range = document.createRange();
    range.selectNodeContents(el);
    const tops = new Set();
    for (const r of Array.from(range.getClientRects()))
      if (r.width > 0 && r.height > 0) tops.add(Math.round(r.top));
    return tops.size;
  };
  const sections = Array.from(document.querySelectorAll('main section[id]'));
  const over = sections.find((s) => s.scrollWidth > s.clientWidth + 1);
  const heroSec = sections.find((s) => s.querySelector('.site-hero__heading'));
  const btn = heroSec ? heroSec.querySelector('.site-btn--primary') : null;
  // 主ボタンの文字と背景の色のコントラスト比（WCAG の相対輝度）。背景が透明なら測らない
  const rgb = (c) => (c.match(/[\\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  let ctaContrast = null;
  if (btn) {
    const st = getComputedStyle(btn);
    const bg = rgb(st.backgroundColor);
    if (bg.length >= 3 && (bg.length < 4 || bg[3] > 0.9)) {
      const a = lum(rgb(st.color));
      const b = lum(bg);
      ctaContrast = Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
    }
  }
  return {
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    overflowSection: over ? over.id : null,
    hero: heroSec
      ? {
          sectionId: heroSec.id,
          headingLines: lines(heroSec.querySelector('.site-hero__heading')),
          ctaLines: lines(btn),
          ctaBottom: btn ? btn.getBoundingClientRect().bottom : null,
          ctaContrast,
        }
      : null,
    hasScene: !!document.querySelector('.site-scene'),
    canvas: !!document.querySelector('.site-scene canvas'),
    innerHeight: window.innerHeight,
  };
})()`;

export class BrowserRenderer implements Reviewer {
  readonly version = `browser-${RENDERER_VERSION}`;
  private server: Server | null = null;
  private base = '';
  private browser: Browser | null = null;
  private runtime: RuntimeBundle | null = null;
  private pages = new Map<string, string>();
  private seq = 0;

  constructor(private readonly runtimeDir = 'dist/site-runtime') {}

  private starting: Promise<void> | null = null;

  /** 描画の口とブラウザを起動する（同時に呼ばれても 1 回だけ。失敗したら次の呼び出しでやり直す） */
  start(): Promise<void> {
    this.starting ??= this.launch().catch((err: unknown) => {
      this.starting = null;
      throw err;
    });
    return this.starting;
  }

  private async launch(): Promise<void> {
    // ブラウザの部品（開発用の依存）を先に読む。本番のワーカーの像では読めず、ここで失敗する（確認を飛ばす）
    const { chromium } = await import('@playwright/test');
    this.runtime = await loadRuntimeBundle(this.runtimeDir);
    const rt = this.runtime;
    this.server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname.startsWith('/_m/r/')) {
        const file = url.pathname.slice('/_m/r/'.length);
        const entry = rt.manifest.files.find((f) => f.path === file);
        if (!entry) return res.writeHead(404).end();
        res.writeHead(200, { 'content-type': entry.contentType });
        return res.end(await rt.read(file));
      }
      const html = this.pages.get(url.pathname);
      if (!html) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    try {
      this.browser = await chromium.launch(
        process.env.PLAYWRIGHT_CHROMIUM_PATH
          ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
          : {},
      );
    } catch (err) {
      // 起動に失敗したら描画の口を閉じる（やり直すたびに口が残らないように）
      await new Promise<void>((r) => this.server!.close(() => r()));
      this.server = null;
      throw err;
    }
  }

  async close(): Promise<void> {
    await this.browser?.close();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
    this.server = null;
    this.browser = null;
    this.starting = null;
  }

  /** 文書の各ページを描き、ページの ID ごとの URL を返す（lang の訳を当てて描く） */
  load(doc: SiteDocument, lang: SiteLang = defaultLang(doc)): Map<string, string> {
    const rt = this.runtime!.manifest;
    const ldoc = localizeDocument(doc, lang);
    const id = ++this.seq;
    const urls = new Map<string, string>();
    for (const page of ldoc.pages) {
      const html = renderPublishedPage({
        doc: ldoc,
        page,
        lang,
        publishedLangs: [lang],
        assets: { url: () => null, illustrative: () => false },
        runtime: {
          script: `/_m/r/${rt.script}`,
          styles: rt.styles.map((s) => `/_m/r/${s}`),
          vendorBase: `/_m/r/${rt.vendorBase}`,
        },
      });
      const path = `/d${id}/${page.id}`;
      this.pages.set(path, html);
      urls.set(page.id, `${this.base}${path}`);
    }
    return urls;
  }

  /** 大きさ（PC・スマホ）と、録画の保存先・「動きを減らす」設定を指定してブラウザの文脈を作る */
  async context(
    viewport: keyof typeof VIEWPORTS,
    opts: { video?: string; reducedMotion?: boolean } = {},
  ): Promise<BrowserContext> {
    return this.browser!.newContext({
      viewport: VIEWPORTS[viewport],
      deviceScaleFactor: 1,
      reducedMotion: opts.reducedMotion ? 'reduce' : 'no-preference',
      ...(viewport === 'mobile' ? { isMobile: true, hasTouch: true } : {}),
      ...(opts.video ? { recordVideo: { dir: opts.video, size: VIEWPORTS[viewport] } } : {}),
    });
  }

  /** ページを開き、3D の描画面を少し待つ */
  async open(ctx: BrowserContext, url: string) {
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'load' });
    if (await page.$('.site-scene'))
      await page.waitForSelector('.site-scene canvas', { timeout: 4000 }).catch(() => undefined);
    return page;
  }

  private async measure(ctx: BrowserContext, url: string): Promise<Measured> {
    const page = await this.open(ctx, url);
    try {
      return (await page.evaluate(MEASURE_SCRIPT)) as Measured;
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  /** 確認のために開いているブラウザの文脈の数（試験で後片付けを確かめる） */
  get openContexts(): number {
    return this.browser?.contexts().length ?? 0;
  }

  /** 描画の口に置いている確認用のページの数（試験で後片付けを確かめる） */
  get loadedPages(): number {
    return this.pages.size;
  }

  /**
   * 文書を描いて欠陥を測る。signal が中止されたら、この確認で開いた文脈（ページ）をすべて閉じてから、中止の理由で
   * 失敗にする。測定の終わりは待たない（Playwright の newPage は、文脈を閉じても終わらないことがある）。描画の口に
   * 置いたページも消す（P1-A-005。ブラウザ自体は次の確認で使い回す）
   */
  async review(doc: SiteDocument, lang: SiteLang, signal?: AbortSignal): Promise<RenderIssue[]> {
    signal?.throwIfAborted();
    await this.start();
    signal?.throwIfAborted();
    const urls = this.load(doc, lang);
    /** この確認で作った文脈（作成中を含む） */
    const contexts = new Set<Promise<BrowserContext>>();
    try {
      const work = this.measureAll(urls, signal, contexts);
      if (!signal) return await work;
      return await new Promise<RenderIssue[]>((resolve, reject) => {
        const onAbort = () => {
          work.catch(() => undefined);
          void Promise.allSettled(
            [...contexts].map((c) => c.then((ctx) => ctx.close().catch(() => undefined))),
          ).then(() => reject(signal.reason));
        };
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort, { once: true });
        work.then(
          (v) => {
            signal.removeEventListener('abort', onAbort);
            resolve(v);
          },
          (e: unknown) => {
            // 中止による失敗は、文脈を閉じ終えてから onAbort が伝える
            if (signal.aborted) return;
            signal.removeEventListener('abort', onAbort);
            reject(e);
          },
        );
      });
    } finally {
      for (const url of urls.values()) this.pages.delete(new URL(url).pathname);
    }
  }

  private async measureAll(
    urls: Map<string, string>,
    signal: AbortSignal | undefined,
    contexts: Set<Promise<BrowserContext>>,
  ): Promise<RenderIssue[]> {
    const issues: RenderIssue[] = [];
    for (const viewport of ['desktop', 'mobile'] as const) {
      signal?.throwIfAborted();
      const created = this.context(viewport);
      contexts.add(created);
      const ctx = await created;
      try {
        for (const [pageId, url] of urls) {
          signal?.throwIfAborted();
          const m = await this.measure(ctx, url);
          if (m.overflow > 1)
            issues.push({
              kind: 'horizontal_overflow',
              pageId,
              ...(m.overflowSection ? { sectionId: m.overflowSection } : {}),
              viewport,
              measured: m.overflow,
              limit: 0,
            });
          if (m.hero) {
            if (m.hero.headingLines > LIMITS.headingLines)
              issues.push({
                kind: 'heading_lines',
                pageId,
                sectionId: m.hero.sectionId,
                viewport,
                measured: m.hero.headingLines,
                limit: LIMITS.headingLines,
              });
            if (m.hero.ctaLines > LIMITS.ctaLines)
              issues.push({
                kind: 'cta_wrap',
                pageId,
                sectionId: m.hero.sectionId,
                viewport,
                measured: m.hero.ctaLines,
                limit: LIMITS.ctaLines,
              });
            if (
              viewport === 'desktop' &&
              m.hero.ctaContrast !== null &&
              m.hero.ctaContrast < LIMITS.ctaContrast
            )
              issues.push({
                kind: 'cta_contrast',
                pageId,
                sectionId: m.hero.sectionId,
                viewport,
                measured: m.hero.ctaContrast,
                limit: LIMITS.ctaContrast,
              });
            if (
              viewport === 'mobile' &&
              m.hero.ctaBottom !== null &&
              m.hero.ctaBottom > m.innerHeight
            )
              issues.push({
                kind: 'cta_below_fold',
                pageId,
                sectionId: m.hero.sectionId,
                viewport,
                measured: Math.round(m.hero.ctaBottom),
                limit: m.innerHeight,
              });
          }
          if (m.hasScene && !m.canvas)
            issues.push({ kind: 'scene_missing', pageId, viewport, measured: 0, limit: 1 });
        }
      } finally {
        await ctx.close().catch(() => undefined);
        contexts.delete(created);
      }
    }
    return issues;
  }
}
