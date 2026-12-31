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
  type Locator,
  type Page,
} from '@playwright/test';
import decodeQR from 'qr/decode.js';
import sharp from 'sharp';
import { totpCode, totpStep } from '../src/server/auth/totp';
import {
  API_CSP,
  hstsValue,
  NO_STORE,
  pageCsp,
  PERMISSIONS_POLICY,
  UPLOADED_FILE_CSP,
} from '../src/server/security-headers';
import { PNG_1x1 } from '../test/factories';
import {
  adminCli,
  apiSignUp,
  ask3d,
  fetchSite,
  PASSWORD,
  SiteApi,
  snap,
  uniqueEmail,
  uploadAsset,
  withE2eDb,
} from './helpers';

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

type RequestFactory = { request: { newContext: (o: object) => Promise<APIRequestContext> } };

/** Signing up is limited per address, so every account of this file may bring an address of its own */
async function newAccount(
  playwright: RequestFactory,
  name: string,
  n: number,
  opts: { verified?: boolean } = {},
): Promise<Account> {
  const request = await playwright.request.newContext({
    baseURL: test.info().project.use.baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': xffOf(projectName(), n) },
  });
  const email = uniqueEmail('sec');
  const { org } = await apiSignUp(request, name, { email, ...opts });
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

    // A path with a broken escape is a wrong request, not an error of the server, on both kinds of hosts
    const broken = await get('/%zz');
    expect(broken.status).toBe(400);
    expect(broken.h['x-content-type-options']).toBe('nosniff');
    for (const p of ['/%zz', '/_m/d/%zz', '/a%E3%81'])
      expect((await fetchSite(`${fx.siteUrl}${p}`)).status, p).toBe(400);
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
    await ask3d(context);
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
    await ask3d(visitor);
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

/** What an authenticator app reads from the QR code on the screen */
async function scan(qr: Locator): Promise<URL> {
  // To hide the caret Playwright adds a style to the page, which the policy of the page refuses in WebKit
  const { data, info } = await sharp(await qr.screenshot({ caret: 'initial' }))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return new URL(decodeQR({ width: info.width, height: info.height, data }));
}

/** The code an authenticator app shows for a key, `offset` 30-second steps from now */
function appCode(key: string, offset = 0): string {
  const bits = [...key]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  return totpCode(secret, totpStep() + offset);
}

/** Six digits that no step around now has */
function wrongCode(key: string): string {
  const right = [-2, -1, 0, 1, 2].map((o) => appCode(key, o));
  return ['000000', '111111', '222222', '333333', '444444', '555555'].find(
    (c) => !right.includes(c),
  )!;
}

/** Another browser of the same user, logged in with the password */
async function otherDevice(
  playwright: RequestFactory,
  email: string,
  n: number,
  userAgent?: string,
): Promise<APIRequestContext> {
  const request = await playwright.request.newContext({
    baseURL: test.info().project.use.baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': xffOf(projectName(), n) },
    ...(userAgent ? { userAgent } : {}),
  });
  const res = await request.post('/api/v1/auth/login', { data: { email, password: PASSWORD } });
  expect(res.status(), await res.text()).toBe(200);
  return request;
}

const me = async (request: APIRequestContext) => (await request.get('/api/v1/auth/me')).status();
const button = (within: Page | Locator, name: string) =>
  within.getByRole('button', { name, exact: true });
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const password = (within: Page | Locator) => within.getByLabel('パスワード', { exact: true });
/** The message about something that did not work. Next keeps an empty element of the same role on every page */
const problem = (within: Page | Locator) => within.getByRole('alert').filter({ hasText: /\S/ });

async function logOut(page: Page) {
  await page.goto('/app/account');
  await button(page, 'ログアウト').click();
  await page.waitForURL('**/login');
}

async function enterPassword(page: Page, email: string) {
  await page.getByLabel('メールアドレス').fill(email);
  await password(page).fill(PASSWORD);
  await button(page, 'ログイン').click();
}

/** Sets up two-factor login on the page that is open. Returns the key and the recovery codes */
async function setUpTwoFactor(page: Page) {
  await password(page).fill(PASSWORD);
  await button(page, 'QRコードを表示する').click();
  const uri = await scan(page.getByTestId('two-factor-qr'));
  const key = uri.searchParams.get('secret')!;
  const code = page.getByLabel('認証アプリに表示された6桁のコード');
  await code.fill(wrongCode(key));
  await button(page, '2段階認証を有効にする').click();
  await expect(problem(page)).toContainText('コードが正しくありません');
  await code.fill(appCode(key));
  await button(page, '2段階認証を有効にする').click();
  const items = page.getByTestId('recovery-codes').getByRole('listitem');
  await expect(items).toHaveCount(10);
  return { uri, key, recoveryCodes: await items.allInnerTexts() };
}

test('a person changes the own name, and the log of the organization says so', async ({
  page,
  context,
  playwright,
}) => {
  const user = await newAccount(playwright, `名前の変更（${projectName()}）`, 7);
  await context.addCookies(user.cookies);
  await page.goto('/app/account');
  const profile = card(page, '登録内容');
  await expect(profile).toContainText(user.email);
  await profile.getByLabel('名前', { exact: true }).fill('佐藤 花子');
  await button(profile, '名前を変更').click();
  await expect(profile.getByRole('status')).toHaveText('名前を変更しました');
  await expect(page.locator('.adm-top__name')).toHaveText('佐藤 花子');
  await page.goto(`/app/${user.org.slug}/audit`);
  const entry = page.getByRole('main').getByText('メンバーが名前を変更');
  await expect(entry.first()).toBeVisible();
});

async function securityMails(email: string): Promise<string[]> {
  const { rows } = await withE2eDb((c) =>
    c.query<{ kind: string }>(
      `select kind from email_outbox where to_address = $1 and kind like 'security.%' order by created_at`,
      [email],
    ),
  );
  return rows.map((r) => r.kind);
}

test.describe('two-factor login', () => {
  test('set up, log in with a code and with a recovery code, turn off', async ({
    page,
    context,
    playwright,
  }) => {
    test.setTimeout(120_000);
    const violations = await watchViolations(context);
    const user = await newAccount(playwright, `2段階認証（${projectName()}）`, 2);
    const elsewhere = await otherDevice(playwright, user.email, 2);
    await context.addCookies(user.cookies);

    await page.goto('/app/account');
    await expect(card(page, '2段階認証')).toContainText('未設定');
    await snap(page, 'security-account', { fullPage: true, mobile: true });
    await page.getByRole('link', { name: '2段階認証を設定する' }).click();
    await page.waitForURL('**/app/account/two-factor');
    const { uri, key, recoveryCodes } = await setUpTwoFactor(page);
    expect(uri.protocol).toBe('otpauth:');
    expect(decodeURIComponent(uri.pathname)).toContain(user.email);
    expect(recoveryCodes.every((c) => /^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/.test(c))).toBe(true);
    expect(new Set(recoveryCodes).size).toBe(10);
    await snap(page, 'security-recovery-codes', {
      fullPage: true,
      mobile: true,
      mask: [page.getByTestId('recovery-codes')],
    });
    // The file is made in the browser, which the policy of the page must not stop
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      button(page, 'テキストファイルで保存する').click(),
    ]);
    expect(file.suggestedFilename()).toBe('voxigon-recovery-codes.txt');
    const saved = readFileSync(await file.path(), 'utf8');
    expect(saved).toContain(user.email);
    expect(saved.split('\n').filter((line) => recoveryCodes.includes(line))).toHaveLength(10);
    // The other device has to log in again, this one stays
    expect(await me(elsewhere)).toBe(401);
    expect(await me(page.request)).toBe(200);
    await button(page, '保存したので次へ進む').click();
    await page.waitForURL('**/app/account');
    await expect(card(page, '2段階認証')).toContainText('有効');

    // The password alone opens nothing
    await logOut(page);
    await enterPassword(page, user.email);
    await expect(page.getByLabel('6桁のコード')).toBeFocused();
    await snap(page, 'security-login-code', { mobile: true });
    expect(await me(page.request)).toBe(401);
    expect((await context.cookies()).map((c) => c.name)).not.toContain('vx_session');
    const closed = await page.request.get(`/app/${user.org.slug}`, { maxRedirects: 0 });
    expect([closed.status(), closed.headers().location]).toEqual([
      307,
      expect.stringMatching(/^\/login\?/),
    ]);
    await page.getByLabel('6桁のコード').fill(wrongCode(key));
    await button(page, 'ログイン').click();
    await expect(problem(page)).toContainText('コードが正しくありません');
    // The code that confirmed the setup is used up, so this is the next one
    const code = appCode(key, 1);
    await page.getByLabel('6桁のコード').fill(code);
    await button(page, 'ログイン').click();
    await page.waitForURL(`**/app/${user.org.slug}`);

    // A code that somebody has watched is worth nothing
    await logOut(page);
    await enterPassword(page, user.email);
    await page.getByLabel('6桁のコード').fill(code);
    await button(page, 'ログイン').click();
    await expect(problem(page)).toContainText(/使用済み|正しくありません/);
    await button(page, '認証アプリを使えない場合').click();
    await page.getByLabel('リカバリーコード').fill(recoveryCodes[0]!);
    await button(page, 'ログイン').click();
    await page.waitForURL(`**/app/${user.org.slug}`);

    // Turning it off takes the password and a second factor. A used recovery code is none
    await page.goto('/app/account/two-factor');
    await expect(page.getByText('残り9個')).toBeVisible();
    await snap(page, 'security-manage', { fullPage: true, mobile: true });
    await button(page, '2段階認証を無効にする').click();
    const off = page.getByRole('dialog', { name: '2段階認証を無効にする', exact: true });
    await password(off).fill(PASSWORD);
    await off.getByLabel('6桁のコード、またはリカバリーコード').fill(recoveryCodes[0]!);
    await button(off, '2段階認証を無効にする').click();
    await expect(problem(off)).toContainText('リカバリーコードが正しくないか、使用済みです');
    await off.getByLabel('6桁のコード、またはリカバリーコード').fill(recoveryCodes[1]!);
    await button(off, '2段階認証を無効にする').click();
    await expect(page.getByRole('status')).toContainText('2段階認証を無効にしました');
    await expect(button(page, 'QRコードを表示する')).toBeVisible();

    await logOut(page);
    await enterPassword(page, user.email);
    await page.waitForURL(`**/app/${user.org.slug}`);
    expect(await securityMails(user.email)).toEqual([
      'security.two_factor_enabled',
      'security.recovery_code_used',
      'security.recovery_code_used',
      'security.two_factor_disabled',
    ]);
    expect(violations).toEqual([]);
    await elsewhere.dispose();
  });

  test('an address nobody has confirmed cannot get a second factor', async ({
    page,
    context,
    playwright,
  }) => {
    const user = await newAccount(playwright, '未確認の組織', 3, { verified: false });
    await context.addCookies(user.cookies);
    await page.goto('/app/account/two-factor');
    const first = card(page, '先にメールアドレスを確認する');
    await expect(first).toContainText(user.email);
    await expect(password(page)).toHaveCount(0);
    await button(first, '確認メールを再送する').click();
    await expect(first.getByRole('status')).toContainText('確認メールを送りました');
    const refused = await page.request.post('/api/v1/auth/two-factor/setup', {
      data: { password: PASSWORD },
    });
    expect((await refused.json()).error.code).toBe('two_factor_email_first');
  });

  test('an organization can require it: a notice first, then nothing opens without it', async ({
    page,
    context,
    browser,
    playwright,
  }) => {
    test.setTimeout(120_000);
    const owner = await newAccount(playwright, `必須の組織（${projectName()}）`, 4);
    const member = await newAccount(playwright, 'メンバーの組織', 5);
    const org = `/app/${owner.org.slug}`;

    // The owner sets it up first, otherwise the setting would close the organization for them too
    const ownerContext = await browser.newContext({ locale: 'ja-JP' });
    await ownerContext.addCookies(owner.cookies);
    const ownerPage = await ownerContext.newPage();
    await ownerPage.goto(`${org}/settings`);
    const policy = card(ownerPage, 'メンバーの2段階認証');
    await expect(policy.getByTestId('two-factor-policy-state')).toHaveText('任意です。');
    await expect(button(policy, '2段階認証を必須にする')).toHaveCount(0);
    await policy.getByRole('link', { name: '2段階認証を設定する' }).click();
    await setUpTwoFactor(ownerPage);
    await button(ownerPage, '保存したので次へ進む').click();
    await ownerPage.waitForURL(`**${org}/settings`);

    const invited = await ownerPage.request.post(`/api/v1/orgs/${owner.org.id}/invitations`, {
      data: { email: member.email, role: 'editor' },
    });
    expect(invited.status(), await invited.text()).toBe(200);
    const token = await withE2eDb(async (c) => {
      const { rows } = await c.query<{ body_text: string }>(
        `select body_text from email_outbox where to_address = $1 and kind = 'invitation'`,
        [member.email],
      );
      return /token=([A-Za-z0-9_-]+)/.exec(rows[0]!.body_text)![1]!;
    });
    await context.addCookies(member.cookies);
    const accepted = await page.request.post('/api/v1/invitations/accept', { data: { token } });
    expect(accepted.status(), await accepted.text()).toBe(200);

    // With a period of grace: everything works, and a notice says until when
    await ownerPage.reload();
    await expect(policy).toContainText('未設定のメンバー（1人）');
    await button(policy, '2段階認証を必須にする').click();
    await expect(policy.getByRole('status')).toHaveText('2段階認証を必須にしました。');
    await expect(policy.getByTestId('two-factor-policy-state')).toContainText('から必須になります');
    await snap(ownerPage, 'security-org-policy', { fullPage: true, mobile: true });
    await page.goto(org);
    await expect(page).toHaveURL(new RegExp(`${org}$`));
    await expect(page.getByTestId('two-factor-banner')).toContainText('から2段階認証が必要です');

    // Without grace: the organization is closed for this member until it is set up, their own one is not
    await button(policy, '2段階認証を任意に戻す').click();
    await policy.getByLabel('未設定のメンバーの期限').selectOption('0');
    await button(policy, '2段階認証を必須にする').click();
    await expect(policy.getByTestId('two-factor-policy-state')).toContainText('必須です');
    const api = await page.request.get(`/api/v1/orgs/${owner.org.id}/sites`);
    expect([api.status(), (await api.json()).error.code]).toEqual([403, 'two_factor_required']);
    await page.goto(`/app/${member.org.slug}`);
    await expect(page).toHaveURL(new RegExp(`/app/${member.org.slug}$`));
    await page.goto(org);
    await page.waitForURL('**/app/account/two-factor?next=*');
    await expect(page.getByTestId('two-factor-required')).toContainText(
      'を開くには、2段階認証の設定が必要です',
    );
    await snap(page, 'security-required', { fullPage: true, mobile: true });
    await setUpTwoFactor(page);
    await button(page, '保存したので次へ進む').click();
    await page.waitForURL(`**${org}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByTestId('two-factor-banner')).toHaveCount(0);
    expect((await page.request.get(`/api/v1/orgs/${owner.org.id}/sites`)).status()).toBe(200);
    await ownerContext.close();
  });
});

test.describe('devices that are logged in', () => {
  const IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1';

  test('are listed, can be logged out, and leave when the password changes', async ({
    page,
    context,
    playwright,
  }) => {
    test.setTimeout(90_000);
    const user = await newAccount(playwright, `端末の一覧（${projectName()}）`, 6);
    await context.addCookies(user.cookies);
    const phone = await otherDevice(playwright, user.email, 6, IPHONE);
    const laptop = await otherDevice(playwright, user.email, 6);

    await page.goto('/app/account');
    const rows = page.getByTestId('devices').getByRole('listitem');
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: 'この端末' })).toHaveCount(1);
    const phoneRow = rows.filter({ hasText: 'iPhoneのSafari' });
    await expect(phoneRow).toHaveCount(1);
    await snap(page, 'security-devices', { fullPage: true, mobile: true });
    await phoneRow.getByRole('button').click();
    const section = card(page, 'ログイン中の端末');
    await expect(section.getByRole('status')).toHaveText('端末をログアウトさせました。');
    await expect(rows).toHaveCount(2);
    expect([await me(phone), await me(laptop), await me(page.request)]).toEqual([401, 200, 200]);
    await button(section, 'ほかの端末をすべてログアウトさせる').click();
    await expect(section.getByRole('status')).toHaveText('1台の端末をログアウトさせました。');
    expect([await me(laptop), await me(page.request)]).toEqual([401, 200]);
    await expect(section).toContainText('ほかにログイン中の端末はありません');

    // A new password logs the others out and gives this browser a new token
    const again = await otherDevice(playwright, user.email, 6);
    const session = async () =>
      (await context.cookies()).find((c) => c.name === 'vx_session')!.value;
    const before = await session();
    const next = 'another-long-password-7';
    const form = card(page, 'パスワードの変更');
    await form.getByLabel('今のパスワード').fill(PASSWORD);
    await form.getByLabel('新しいパスワード（10文字以上）').fill(next);
    await button(form, 'パスワードを変更').click();
    await expect(form.getByRole('status')).toContainText('パスワードを変更しました');
    expect([await me(again), await me(page.request)]).toEqual([401, 200]);
    expect(await session()).not.toBe(before);
    expect(await securityMails(user.email)).toEqual(['security.password_changed']);
    await logOut(page);
    await enterPassword(page, user.email);
    await expect(problem(page)).toContainText('正しくありません');
    await password(page).fill(next);
    await button(page, 'ログイン').click();
    await page.waitForURL(`**/app/${user.org.slug}`);
    for (const r of [phone, laptop, again]) await r.dispose();
  });

  test('a new login ends the one it replaces, and scripts cannot read its cookie', async ({
    playwright,
    page,
  }) => {
    const user = await newAccount(playwright, 'ログインのやり直し', 6);
    const browser = await otherDevice(playwright, user.email, 6);
    const cookieOf = async () =>
      (await browser.storageState()).cookies.find((c) => c.name === 'vx_session')!;
    const old = await cookieOf();
    expect(old).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    const res = await browser.post('/api/v1/auth/login', {
      data: { email: user.email, password: PASSWORD },
    });
    expect(res.status()).toBe(200);
    expect((await cookieOf()).value).not.toBe(old.value);
    expect(await me(browser)).toBe(200);
    const stolen = await page.request.get('/api/v1/auth/me', {
      headers: { cookie: `vx_session=${old.value}` },
    });
    expect(stolen.status()).toBe(401);
    await browser.dispose();
  });
});
