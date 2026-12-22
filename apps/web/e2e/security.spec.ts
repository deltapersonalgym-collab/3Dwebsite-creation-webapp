import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createScene } from '@mirai/site-schema';
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Cookie,
  type Page,
} from '@playwright/test';
import {
  API_CSP,
  hstsValue,
  NO_STORE,
  pageCsp,
  PERMISSIONS_POLICY,
  UPLOADED_FILE_CSP,
} from '../src/server/security-headers';
import { PNG_1x1 } from '../test/factories';
import { adminCli, apiSignUp, fetchSite, SiteApi, uniqueEmail, uploadAsset } from './helpers';

// HTTP hardening, two-factor login and session control, seen from outside: the built server, a real browser and
// the real database.

const xffOf = (project: string, n: number) =>
  `203.0.113.${project === 'desktop' ? 30 + n : 40 + n}`;
const projectName = () => test.info().project.name;

interface Account {
  cookies: Cookie[];
  org: { id: string; slug: string };
  email: string;
}

/** Signing up is limited per address, so every account of this file may bring an address of its own */
async function newAccount(
  playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } },
  name: string,
  n: number,
): Promise<Account> {
  const request = await playwright.request.newContext({
    baseURL: test.info().project.use.baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': xffOf(projectName(), n) },
  });
  const email = uniqueEmail('sec');
  const { org } = await apiSignUp(request, name, { email });
  const { cookies } = await request.storageState();
  await request.dispose();
  return { cookies, org, email };
}

/** Everything the policy blocked in the pages of this context, from the page's event and from the console */
async function watchViolations(context: BrowserContext): Promise<string[]> {
  const found: string[] = [];
  await context.exposeBinding('__cspViolation', (_source, v: string) => void found.push(v));
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      const w = window as unknown as { __cspViolation: (v: string) => void };
      w.__cspViolation(`${location.pathname}: ${e.effectiveDirective} blocked ${e.blockedURI}`);
    });
  });
  // The console also carries what is blocked inside a worker or a frame
  context.on('console', (m) => {
    if (/content security policy/i.test(m.text())) found.push(`console: ${m.text()}`);
  });
  return found;
}

const nonceOf = (csp: string) => /'nonce-([^']+)'/.exec(csp)?.[1] ?? '';

test.describe('response headers', () => {
  let fx: Account & { siteId: string; modelId: string; imageId: string; siteUrl: string };

  test.beforeAll(async ({ playwright }, testInfo) => {
    test.setTimeout(90_000);
    const baseURL = testInfo.project.use.baseURL!;
    const account = await newAccount(playwright, `ヘッダーの確認（${testInfo.project.name}）`, 1);
    const request = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': xffOf(testInfo.project.name, 1) },
      storageState: { cookies: account.cookies, origins: [] },
    });
    const model = await uploadAsset(request, baseURL, account.org.id, {
      name: 'compressed.glb',
      mimeType: 'model/gltf-binary',
      buffer: readFileSync(path.join(import.meta.dirname, 'fixtures/models/compressed.glb')),
    });
    const image = await uploadAsset(request, baseURL, account.org.id, {
      name: 'poster.png',
      mimeType: 'image/png',
      buffer: PNG_1x1,
    });
    const site = await SiteApi.create(request, account.org.id, 'ヘッダーの確認');
    const home = (await site.draft()).document.pages[0]!;
    await site.edit([
      {
        op: 'set_scene',
        pageId: home.id,
        scene: {
          ...createScene('product_turntable', '圧縮したモデル'),
          model: { asset: { assetId: model.id } },
          fallbackImage: { assetId: image.id },
        },
      },
    ]);
    const base = `/api/v1/orgs/${account.org.id}/sites/${site.siteId}`;
    const res = await request.post(`${base}/publications`, {
      data: { requestId: `e2e_${randomUUID().slice(0, 12)}`, revisionId: site.head },
    });
    expect(res.status(), await res.text()).toBe(202);
    const { publication } = await res.json();
    await expect
      .poll(
        async () =>
          (await (await request.get(`${base}/publications/${publication.id}`)).json()).publication
            .status,
        { timeout: 40_000 },
      )
      .toBe('succeeded');
    const settings = await (await request.get(base)).json();
    fx = {
      ...account,
      siteId: site.siteId,
      modelId: model.id,
      imageId: image.id,
      siteUrl: `http://${settings.site.subdomain}.sites.localhost:${new URL(baseURL).port}`,
    };
    await request.dispose();
  });

  test('each class of route answers with exactly its own headers', async ({ page, request }) => {
    await page.context().addCookies(fx.cookies);
    const get = async (url: string) => {
      const res = await page.request.get(url, { maxRedirects: 0 });
      return { status: res.status(), h: res.headers() };
    };
    const html = [
      ['/login', false],
      ['/app/account', false],
      ['/no-such-page', false],
      [`/app/${fx.org.slug}`, true],
      [`/app/${fx.org.slug}/sites/${fx.siteId}`, true],
      [`/app/${fx.org.slug}/sites/${fx.siteId}/publish`, true],
    ] as const;
    const nonces = new Set<string>();
    for (const [url, scene] of html) {
      const { h } = await get(url);
      const nonce = nonceOf(h['content-security-policy'] ?? '');
      expect(nonce, url).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      nonces.add(nonce);
      expect(h['content-security-policy'], url).toBe(pageCsp({ nonce, scene }));
      expect(h['content-security-policy'], url).not.toMatch(
        /script-src[^;]*'unsafe-(inline|eval)'/,
      );
      expect(h['x-content-type-options'], url).toBe('nosniff');
      expect(h['x-frame-options'], url).toBe('DENY');
      expect(h['referrer-policy'], url).toBe('strict-origin-when-cross-origin');
      expect(h['permissions-policy'], url).toBe(PERMISSIONS_POLICY);
      expect(h['cross-origin-opener-policy'], url).toBe('same-origin');
      expect(h['cross-origin-resource-policy'], url).toBe('same-origin');
      expect(h['cache-control'], url).toBe(NO_STORE);
      // The test server is plain HTTP. The value for HTTPS is covered by the unit tests
      expect(h['strict-transport-security'], url).toBeUndefined();
    }
    expect(nonces.size).toBe(html.length);
    expect(hstsValue({ hstsMaxAge: 31_536_000, hstsPreload: false })).toBe('max-age=31536000');

    for (const url of ['/api/health', '/api/v1/auth/me', `/api/v1/orgs/${fx.org.id}/sites`]) {
      const { status, h } = await get(url);
      expect(status, url).toBe(200);
      expect(h['content-security-policy'], url).toBe(API_CSP);
      expect(h['x-content-type-options'], url).toBe('nosniff');
      expect(h['cache-control'], url).toContain('no-store');
    }
    const refused = await request.get(`/api/v1/orgs/${fx.org.id}/sites`);
    expect(refused.status()).toBe(401);
    expect(refused.headers()['cache-control']).toBe('no-store');
    expect(refused.headers()['content-security-policy']).toBe(API_CSP);

    const file = await get(`/api/v1/orgs/${fx.org.id}/assets/${fx.imageId}/file`);
    expect(file.status).toBe(200);
    expect(file.h['content-security-policy']).toBe(UPLOADED_FILE_CSP);
    expect(file.h['x-content-type-options']).toBe('nosniff');

    // Not open to visitors: the internal path of the published sites and the unused image converter
    expect((await get('/_next/image?url=%2Fapple-icon.png&w=64&q=75')).status).toBe(404);
    expect((await get('/site-host/example.com')).status).toBe(404);
  });

  test('uploads larger than 10 MB arrive complete, and only on the app host', async ({
    playwright,
  }, testInfo) => {
    const baseURL = testInfo.project.use.baseURL!;
    const request = await playwright.request.newContext({
      baseURL,
      storageState: { cookies: fx.cookies, origins: [] },
    });
    // A PNG with 12 MB of data behind its end
    const buffer = Buffer.concat([PNG_1x1, Buffer.alloc(12 * 1024 * 1024)]);
    const res = await request.post(`/api/v1/orgs/${fx.org.id}/assets`, {
      headers: { origin: baseURL },
      multipart: { file: { name: 'big.png', mimeType: 'image/png', buffer }, rights: 'owned' },
    });
    expect(res.status(), await res.text()).toBe(200);
    expect(res.headers()['content-security-policy']).toBe(API_CSP);
    await request.dispose();
    const onSite = await fetchSite(`${fx.siteUrl}/api/v1/orgs/${fx.org.id}/assets`);
    expect(onSite.status).toBe(404);
  });

  test('no page is blocked by its own policy', async ({ browser, page, context }) => {
    test.setTimeout(120_000);
    const violations = await watchViolations(context);
    const open = async (url: string, status = 200) => {
      expect((await page.goto(url))!.status(), url).toBe(status);
      await expect(page.getByRole('heading', { level: 1 }).first(), url).toBeVisible();
    };
    for (const p of ['/login', '/signup', '/forgot-password']) await open(p);
    await context.addCookies(fx.cookies);

    const ready = async (p: Page) => {
      const s = p.locator('.site-scene').first();
      await s.scrollIntoViewIfNeeded();
      await expect(s).toHaveAttribute('data-scene-state', 'ready', { timeout: 20_000 });
      // The Draco ring and the Meshopt box. A part that cannot be decoded makes the whole model fail
      await expect(s).toHaveAttribute('data-using-model', 'true');
      await expect(s).toHaveAttribute('data-triangles', '652');
    };
    const org = `/app/${fx.org.slug}`;
    const studio = `${org}/sites/${fx.siteId}`;
    await open(org);
    // From the publish screen into the studio without loading a new document: the first page's policy stays in force
    await open(`${studio}/publish`);
    await page.evaluate(() => Object.assign(window, { __sameDocument: true }));
    await page.locator(`a[href="${studio}"]`).first().click();
    await page.waitForURL(`**${studio}`);
    await ready(page);
    expect(
      await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument),
    ).toBe(true);
    await page.goto(studio);
    await ready(page);
    for (const p of ['assets', 'members', 'settings', 'audit', 'billing', 'extensions', 'support'])
      await open(`${org}/${p}`);
    for (const p of ['publish', 'facts', 'forms', 'insights', 'extensions'])
      await open(`${studio}/${p}`);
    await open('/app/account');
    await page.goto(`/preview/${fx.org.slug}/${fx.siteId}`);
    await ready(page);
    await open('/no-such-page', 404);

    adminCli(['operator', 'grant', fx.email]);
    try {
      for (const p of ['customers', 'extensions', 'support']) await open(`/ops/${p}`);
    } finally {
      adminCli(['operator', 'revoke', fx.email]);
    }

    // The published site, as a visitor without a session
    const visitor = await browser.newContext({ locale: 'ja-JP' });
    const onSite = await watchViolations(visitor);
    const published = await visitor.newPage();
    await published.goto(`${fx.siteUrl}/`);
    await ready(published);
    await visitor.close();
    expect(onSite).toEqual([]);
    expect(violations).toEqual([]);
  });

  test('the policy does block a script that is not ours', async ({ page, context }) => {
    // The check above is worth something only if a violation is seen here
    const violations = await watchViolations(context);
    await page.goto('/login');
    await page.evaluate(() => {
      const s = document.createElement('div');
      s.innerHTML = '<img src="https://example.invalid/x.png">';
      document.body.append(s);
      document.body.insertAdjacentHTML(
        'beforeend',
        '<button onclick="window.__ran = 1">x</button>',
      );
      (document.body.lastElementChild as HTMLButtonElement).click();
    });
    await expect.poll(() => violations.join('\n')).toContain('img-src blocked');
    await expect.poll(() => violations.join('\n')).toContain('script-src-attr blocked inline');
    expect(
      await page.evaluate(() => (window as unknown as { __ran?: number }).__ran),
    ).toBeUndefined();
  });
});
