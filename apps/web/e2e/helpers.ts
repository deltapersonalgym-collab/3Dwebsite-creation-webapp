import { execFileSync } from 'node:child_process';
import http from 'node:http';
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import pg from 'pg';
import { E2E_DATABASE_URL, E2E_ENV } from './env';

export const PASSWORD = 'correct-horse-battery-9';

export function uniqueEmail(tag: string) {
  return `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

/**
 * For `test.use`: the visitors of a file come from an address of its own, the last number per project. Sign-ups are
 * counted by address, ten in an hour, and the address of the configuration has to last for the files without this.
 */
export const ownAddress = (desktop: number, phone: number) => ({
  extraHTTPHeaders: async (
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the names of the fixtures from it
    {},
    use: (headers: Record<string, string>) => Promise<void>,
    info: TestInfo,
  ) => use({ 'x-forwarded-for': `203.0.113.${info.project.name === 'desktop' ? desktop : phone}` }),
});

/** 管理コマンド（本番と同じ dist/admin.mjs。OPERATIONS.md の手順）を E2E の環境で実行する */
export function adminCli(args: string[]): string {
  return execFileSync('node', ['dist/admin.mjs', ...args], {
    env: { ...process.env, ...E2E_ENV },
    encoding: 'utf8',
  });
}

/**
 * API から登録する（セッション Cookie は request に保存される）。
 * E2E は決済サービスを使う設定で動くため、機能の試験に使う組織には個別の契約（Team）を付けて
 * Free プランの上限に当たらないようにする。plan: 'free' なら登録のまま（契約の試験用）。
 */
export async function apiSignUp(
  request: APIRequestContext,
  orgName: string,
  opts: {
    plan?: 'free' | 'team';
    email?: string;
    displayName?: string;
    /** false なら確認メールのリンクを開かない（D-13：未確認の人は AI を使えない） */
    verified?: boolean;
  } = {},
) {
  const email = opts.email ?? uniqueEmail('api');
  const res = await request.post('/api/v1/auth/signup', {
    data: {
      displayName: opts.displayName ?? '試験 太郎',
      orgName,
      email,
      password: PASSWORD,
    },
  });
  expect(res.status(), await res.text()).toBe(200);
  const body = (await res.json()) as { org: { id: string; slug: string } };
  if (opts.verified !== false) await verifyEmail(request, email);
  if ((opts.plan ?? 'team') === 'team')
    adminCli(['plan', 'grant', body.org.slug, 'team', 'E2Eの機能試験']);
  return body;
}

/** 最後に届いた確認メールの URL（/verify-email?token=…） */
export async function verifyEmailUrl(email: string): Promise<string> {
  const body = await withE2eDb(
    async (c) =>
      (
        await c.query(
          `select body_text from email_outbox where to_address = $1 and kind = 'email_verify'
           order by created_at desc limit 1`,
          [email],
        )
      ).rows[0]?.body_text as string | undefined,
  );
  const m = body?.match(/\/verify-email\?token=[A-Za-z0-9_-]+/);
  if (!m) throw new Error(`確認メールがありません: ${email}`);
  return m[0];
}

/** 確認メールのリンクを開いたのと同じ API でメールアドレスを確認する */
export async function verifyEmail(request: APIRequestContext, email: string) {
  const token = new URL(await verifyEmailUrl(email), 'http://x').searchParams.get('token');
  const res = await request.post('/api/v1/auth/verify-email', { data: { token } });
  expect(res.status(), await res.text()).toBe(200);
}

/**
 * As if the visitor had asked for the 3D before. The browsers of the tests have no graphics chip, and
 * there a scene with a picture shows only the picture until then.
 */
export const ask3d = (on: Page | BrowserContext) =>
  on.addInitScript(() => {
    try {
      sessionStorage.setItem('voxigon-3d', 'on');
    } catch {
      // Pages without an origin have no storage
    }
  });

/**
 * For tests about a device without a graphics chip. Chromium and Firefox say that they draw in software
 * here. WebKit names a chip of Apple on every machine, so the page is told what is true.
 */
export async function withoutChip(on: Page | BrowserContext) {
  const browser = 'browser' in on ? on.browser() : on.context().browser();
  if (browser?.browserType().name() !== 'webkit') return;
  await on.addInitScript(() => {
    for (const { prototype } of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const ask = prototype.getParameter;
      prototype.getParameter = function (this: WebGLRenderingContext, name: number) {
        // UNMASKED_RENDERER_WEBGL
        return name === 0x9246 ? 'llvmpipe' : ask.call(this, name);
      };
    }
  });
}

/**
 * Whether a line about the content policy comes from a screenshot. In WebKit Playwright puts a style of its own on
 * the page for every one, which our policy refuses. Chromium and Firefox check the same pages without an exception.
 */
export function byScreenshot(on: Page | BrowserContext, line: string) {
  const browser = 'browser' in on ? on.browser() : on.context().browser();
  if (browser?.browserType().name() !== 'webkit') return false;
  return (
    line.startsWith('Refused to apply a stylesheet because') ||
    line.endsWith('style-src-elem blocked inline')
  );
}

/** サイトの下書きを API で編集する（基準版を追跡する） */
export class SiteApi {
  head = '';
  constructor(
    private request: APIRequestContext,
    readonly orgId: string,
    readonly siteId: string,
  ) {}

  static async create(
    request: APIRequestContext,
    orgId: string,
    name: string,
    o: { template?: string } = {},
  ) {
    const res = await request.post(`/api/v1/orgs/${orgId}/sites`, { data: { name, ...o } });
    expect(res.status()).toBe(200);
    const { site } = await res.json();
    const api = new SiteApi(request, orgId, site.id);
    await api.draft();
    return api;
  }

  async draft() {
    const res = await this.request.get(`/api/v1/orgs/${this.orgId}/sites/${this.siteId}`);
    const body = await res.json();
    this.head = body.revision.id;
    return body as {
      document: { pages: { id: string; slug: string; sections: { id: string }[] }[] } & Record<
        string,
        unknown
      >;
      revision: { id: string; number: number };
      migratedFrom: number | null;
    };
  }

  async edit(ops: unknown[]) {
    const res = await this.request.post(`/api/v1/orgs/${this.orgId}/sites/${this.siteId}/edits`, {
      data: { baseRevisionId: this.head, ops },
    });
    const body = await res.json();
    expect(res.status(), JSON.stringify(body)).toBe(200);
    this.head = body.revision.id;
    return body;
  }
}

/** Waits until an element has stood still for some frames. After a change of size the studio needs a few. */
export const settled = (what: Locator) =>
  what.evaluate(async (element) => {
    for (let [was, still] = ['', 0]; still < 12; ) {
      const { x, y, width, height } = element.getBoundingClientRect();
      const now = [x, y, width, height].join();
      still = now === was ? still + 1 : 0;
      was = now;
      await new Promise(requestAnimationFrame);
    }
  });

/** What `movers` matches and lies over something that `others` matches, as "name / name". */
export const overlaps = (root: Locator, movers: string, others: string) =>
  root.evaluate(
    (el, [a, b]) => {
      const boxes = (names: string) =>
        [...el.querySelectorAll(names)]
          .map((element) => {
            const text = document.createRange();
            text.selectNodeContents(element);
            // A text is as wide as its letters, a button as its shape
            const shape = element.matches('h1, h2, h3, p') ? text : element;
            return {
              name: element.textContent || element.getAttribute('aria-label') || element.className,
              box: shape.getBoundingClientRect(),
            };
          })
          .filter(({ box }) => box.width && box.height);
      const under = boxes(b);
      return boxes(a).flatMap((x) =>
        under
          .filter(
            (y) =>
              x.box.left < y.box.right &&
              y.box.left < x.box.right &&
              x.box.top < y.box.bottom &&
              y.box.top < x.box.bottom,
          )
          .map((y) => `${x.name} / ${y.name}`),
      );
    },
    [movers, others] as const,
  );

/** 素材を登録する（multipart は Origin が必要：CSRF 対策） */
export async function uploadAsset(
  request: APIRequestContext,
  baseURL: string,
  orgId: string,
  file: { name: string; mimeType: string; buffer: Buffer },
  rights = 'owned',
) {
  const res = await request.post(`/api/v1/orgs/${orgId}/assets`, {
    headers: { origin: baseURL },
    multipart: { file, rights },
  });
  const body = await res.json();
  expect(res.status(), JSON.stringify(body)).toBe(200);
  return body.asset as { id: string; currentVersion: number };
}

export async function replaceAsset(
  request: APIRequestContext,
  baseURL: string,
  orgId: string,
  assetId: string,
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  const res = await request.post(`/api/v1/orgs/${orgId}/assets/${assetId}/versions`, {
    headers: { origin: baseURL },
    multipart: { file },
  });
  const body = await res.json();
  expect(res.status(), JSON.stringify(body)).toBe(200);
  return body;
}

/** 利用者の操作によらないレイアウトのずれ（CLS の合計）を記録する */
export async function trackLayoutShift(context: BrowserContext) {
  await context.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[])
        if (!e.hadRecentInput) w.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
}
export const layoutShift = (page: Page) =>
  page.evaluate(() => (window as unknown as { __cls: number }).__cls);

/** What is sent to `path` arrives. The answers of the next requests get lost on the way, as many as the test asks for */
export async function loseAnswers(page: Page, path: string) {
  let left = 0;
  await page.route(path, async (route) => {
    if (left === 0 || route.request().method() === 'GET') return route.continue();
    left -= 1;
    await route.fetch();
    await route.abort('connectionreset');
  });
  return (count: number) => {
    left = count;
  };
}
export const lostConnection = (page: Page) =>
  page.getByRole('alert').filter({ hasText: '通信できませんでした' });

/** 横方向のはみ出しがないこと */
export async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, innerWidth, culprits } = await page.evaluate(() => {
    const vw = window.innerWidth;
    // 要素の外枠に加え、外枠からあふれた中身（折り返せない長い文字列など）も含めた右端
    const right = (el: Element) => {
      // 横にスクロールされていても文書の座標で比べる
      const r = el.getBoundingClientRect();
      return window.scrollX + Math.max(r.right, r.left + el.scrollWidth);
    };
    const over = (el: Element) => right(el) > vw + 0.5;
    // はみ出している要素のうち、子がはみ出していないもの（原因の特定用）
    const culprits = [document.body, ...document.body.querySelectorAll('*')]
      .filter((el) => over(el) && ![...el.children].some(over))
      .sort((a, b) => right(b) - right(a))
      .slice(0, 6)
      .map((el) => {
        const cls =
          typeof el.className === 'string' && el.className.trim()
            ? `.${el.className.trim().split(/\s+/).join('.')}`
            : '';
        const text = (el.textContent ?? '').trim().slice(0, 30);
        return `${el.tagName.toLowerCase()}${cls}「${text}」right=${Math.round(right(el))}`;
      });
    return { scrollWidth: document.documentElement.scrollWidth, innerWidth: vw, culprits };
  });
  expect(scrollWidth, `横にはみ出す要素: ${culprits.join(' / ')}`).toBeLessThanOrEqual(innerWidth);
}

/** 要素が表示領域の横幅に収まり、ほかの要素に覆われずにクリックできること */
export async function expectUsable(page: Page, locator: ReturnType<Page['locator']>) {
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toBeVisible();
  const box = (await locator.boundingBox())!;
  const vw = page.viewportSize()!.width;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw + 0.5);
  // 中心点の最前面の要素が自分（または子孫）であること＝重なって隠れていない
  const onTop = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  });
  expect(onTop).toBe(true);
}

/** E2E の DB を直接書き換える（旧スキーマのデータを用意するためだけに使う） */
export async function withE2eDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({
    connectionString: E2E_DATABASE_URL,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  await c.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('app.bypass_rls', 'on', true)`);
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    await c.end();
  }
}

/**
 * 証跡の画面記録。環境変数 E2E_SHOTS（保存先のディレクトリ）を指定したときだけ撮る。
 * 既定は PC だけ。mobile: true なら幅390pxの端末でも撮る（名前に -390 を付ける）。
 */
export async function snap(
  target: Page | Locator,
  name: string,
  /** mask: 画面記録に残さない部分（秘密鍵など。塗りつぶす） */
  opts: { mobile?: boolean; fullPage?: boolean; mask?: Locator[] } = {},
) {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  const mobile = test.info().project.name === 'mobile-390';
  if (mobile && !opts.mobile) return;
  const path = `${dir}/${name}${mobile ? '-390' : ''}.png`;
  const mask = opts.mask ?? [];
  if ('goto' in target) await target.screenshot({ path, fullPage: opts.fullPage ?? false, mask });
  else await target.screenshot({ path, mask });
}

/** 証跡を撮るときは高精細（2倍）で描く */
export const shotScale = () => (process.env.E2E_SHOTS ? { deviceScaleFactor: 2 } : {});

/**
 * 公開サイト（*.sites.localhost）を Node から取得する。Node は *.localhost を名前解決しないため、
 * 127.0.0.1 に Host を付けて送る（ブラウザは *.localhost をそのまま開ける）。転送は追わない。
 */
export function fetchSite(
  url: string,
  xff = '203.0.113.99',
): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: u.port,
        path: `${u.pathname}${u.search}`,
        headers: { host: u.host, 'x-forwarded-for': xff },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}
