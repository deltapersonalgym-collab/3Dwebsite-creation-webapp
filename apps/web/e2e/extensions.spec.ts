import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ExtensionApiError, ExtensionClient } from '@voxigon/extension-sdk';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Cookie,
  type Page,
} from '@playwright/test';
import { buildManifest } from '../../../examples/sample-extension/src/manifest';
import { SAMPLE_EXTENSION_PORT } from './env';
import {
  adminCli,
  apiSignUp,
  expectNoHorizontalOverflow,
  shotScale,
  SiteApi,
  snap,
  uniqueEmail,
  PASSWORD,
} from './helpers';
import { Studio, write } from './studio';

// M07 の実演（R08）：開発者向け文書の手順どおりに、サンプル拡張（examples/sample-extension）を
// 開発者の組織で登録 → 運営者が審査 → 別の組織のサイトで権限に同意して導入 → 制作スタジオでブロックを置いて公開 →
// 公開ページに枠が出て、拡張に公開イベントが届く。権限外の API は断られる。非互換の版は提出で断られ、
// 権限が増える版は同意して更新。運営者が問題の版を停止すると公開ページは代わりの表示になり、
// サイトの管理者は動作する版に戻せる。拡張のサーバーが止まっても公開ページは代わりの表示で配信を続ける。

const SAMPLE = `http://127.0.0.1:${SAMPLE_EXTENSION_PORT}`;
const STATUS_TOKEN = 'e2e-status-token';
const SAMPLE_DIR = fileURLToPath(new URL('../../../examples/sample-extension', import.meta.url));
const FALLBACK = '営業日はお電話でご確認ください';

interface Account {
  cookies: Cookie[];
  org: { id: string; slug: string };
}
interface Fixture {
  developer: Account;
  customer: Account;
  operator: Account;
  xff: string;
}
let fx: Fixture;

const rand = () => Math.random().toString(36).slice(2, 8);

/** 運営者にする（本番と同じ管理コマンドを使う。OPERATIONS.md の手順） */
function grantOperator(email: string) {
  expect(adminCli(['operator', 'grant', email])).toContain('運営者');
}

test.beforeAll(async ({ playwright }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL!;
  // 登録の回数制限の枠をほかの試験と分ける
  const xff = testInfo.project.name === 'desktop' ? '203.0.113.15' : '203.0.113.25';
  const account = async (name: string, email?: string): Promise<Account> => {
    const request = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': xff },
    });
    let org: Account['org'];
    if (email) {
      const res = await request.post('/api/v1/auth/signup', {
        data: { displayName: '運営 花子', orgName: name, email, password: PASSWORD },
      });
      expect(res.status(), await res.text()).toBe(200);
      org = (await res.json()).org;
    } else {
      org = (await apiSignUp(request, name)).org;
    }
    const cookies = (await request.storageState()).cookies;
    await request.dispose();
    return { cookies, org };
  };
  const p = testInfo.project.name;
  const operatorEmail = uniqueEmail('operator');
  fx = {
    developer: await account(`拡張の開発元（${p}）`),
    customer: await account(`導入する店（${p}）`),
    operator: await account(`運営（${p}）`, operatorEmail),
    xff,
  };
  grantOperator(operatorEmail);
});

async function as(browser: Browser, who: Account): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': fx.xff },
    locale: 'ja-JP',
    viewport: test.info().project.use.viewport ?? undefined,
    ...shotScale(),
  });
  await ctx.addCookies(who.cookies);
  return { ctx, page: await ctx.newPage() };
}

const expectNotice = (page: Page, text: string | RegExp) =>
  expect(page.locator('.adm-alert--ok[role="status"]').filter({ hasText: text })).toBeVisible();

/** 公開を依頼して終わるまで待つ（準備の操作） */
async function publishNow(request: APIRequestContext, site: SiteApi) {
  const base = `/api/v1/orgs/${site.orgId}/sites/${site.siteId}/publications`;
  await site.draft();
  const res = await request.post(base, {
    data: { requestId: `e2e_${rand()}${rand()}`, revisionId: site.head },
  });
  expect(res.status(), await res.text()).toBe(202);
  const id = (await res.json()).publication.id as string;
  await expect
    .poll(
      async () => (await (await request.get(`${base}/${id}`)).json()).publication.status as string,
      { timeout: 30_000 },
    )
    .toBe('succeeded');
}

/** サンプル拡張のサーバーを、開発者が保管した秘密鍵で起動する（README の手順） */
async function startSample(baseURL: string, slug: string, secret: string): Promise<ChildProcess> {
  const child = spawn('pnpm', ['exec', 'tsx', 'src/main.ts'], {
    cwd: SAMPLE_DIR,
    env: {
      ...process.env,
      VOXIGON_BASE_URL: baseURL,
      EXTENSION_ID: slug,
      EXTENSION_SECRET: secret,
      PORT: String(SAMPLE_EXTENSION_PORT),
      STATUS_TOKEN,
    },
    stdio: 'ignore',
    detached: true,
  });
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(`${SAMPLE}/healthz`)).status;
        } catch {
          return 0;
        }
      },
      { timeout: 30_000 },
    )
    .toBe(200);
  return child;
}

async function stopSample(child: ChildProcess) {
  if (child.exitCode !== null || !child.pid) return;
  process.kill(-child.pid, 'SIGTERM');
  await expect
    .poll(
      async () => {
        try {
          await fetch(`${SAMPLE}/healthz`);
          return 'up';
        } catch {
          return 'down';
        }
      },
      { timeout: 15_000 },
    )
    .toBe('down');
}

interface SampleState {
  installationId: string;
  version: string | null;
  siteName: string | null;
  publishedPages: number;
  hours: string | null;
  events: number;
}
async function sampleStatus(): Promise<SampleState[]> {
  const res = await fetch(`${SAMPLE}/status`, {
    headers: { authorization: `Bearer ${STATUS_TOKEN}` },
  });
  return ((await res.json()) as { installations: SampleState[] }).installations;
}

/** 公開ページを新しい閲覧者として開き、拡張のブロックの位置まで送る */
async function openPublic(browser: Browser, url: string) {
  const ctx = await browser.newContext({ locale: 'ja-JP', ...shotScale() });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.locator('[data-voxigon-ext]').scrollIntoViewIfNeeded();
  return { ctx, page };
}

/** 公開ページの状態が state になるまで開き直す（配信の対応表のキャッシュは数秒） */
async function expectPublicBlock(browser: Browser, url: string, state: 'frame' | 'fallback') {
  await expect
    .poll(
      async () => {
        const { ctx, page } = await openPublic(browser, url);
        try {
          const frames = await page.locator('iframe.site-ext-frame').count();
          const fallbackVisible = await page.getByText(FALLBACK).isVisible();
          return frames > 0 && !fallbackVisible
            ? 'frame'
            : frames === 0 && fallbackVisible
              ? 'fallback'
              : 'mixed';
        } finally {
          await ctx.close();
        }
      },
      { timeout: 30_000 },
    )
    .toBe(state);
}

test('外部の開発者の手順で拡張を登録・審査・導入・更新し、停止・障害でも公開ページを配信して前の版に戻せる（R08）', async ({
  browser,
}) => {
  test.skip(
    test.info().project.name !== 'desktop',
    '一連の流れは PC で1回確かめる（狭い画面は次の試験）',
  );
  test.setTimeout(360_000);
  const baseURL = test.info().project.use.baseURL!;
  const port = new URL(baseURL).port;
  const slug = `example.calendar-${rand()}`;
  const manifest = (version: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify(
      { ...buildManifest({ publicUrl: SAMPLE, version, extensionId: slug }), ...extra },
      null,
      2,
    );

  const dev = await as(browser, fx.developer);
  const op = await as(browser, fx.operator);
  const shop = await as(browser, fx.customer);
  let sample: ChildProcess | null = null;
  try {
    // --- 1. 開発者：登録（問題は場所と理由つき）→ 秘密鍵は一度だけ表示 ---
    await dev.page.goto(`/app/${fx.developer.org.slug}/extensions`);
    const register = dev.page.getByRole('form', { name: '拡張の登録' });
    await register
      .getByLabel('manifest（JSON）')
      .fill(manifest('1.0.0', { webhook: { url: 'ftp://calendar.example/hooks', events: [] } }));
    await register.getByRole('button', { name: '登録して審査に出す' }).click();
    await expect(dev.page.getByRole('alert', { name: 'manifestの問題' })).toContainText(
      'webhook.url',
    );
    await register.getByLabel('manifest（JSON）').fill(manifest('1.0.0'));
    await register.getByRole('button', { name: '登録して審査に出す' }).click();
    await expectNotice(dev.page, '（版1.0.0）を登録し、審査に出しました');
    const secretBox = dev.page.getByTestId('extension-secret');
    const secret = (await secretBox.locator('code.adm-secret').textContent())!.trim();
    expect(secret).toMatch(/^vxs_/);
    await snap(dev.page, 'ext-dev-registered', {
      mask: [secretBox.locator('code.adm-secret')],
    });
    await secretBox.getByRole('button', { name: '保管したので閉じる' }).click();
    await expect(secretBox).toHaveCount(0);
    await expect(dev.page.getByTestId('dev-version-1.0.0')).toContainText('審査待ち');

    // 拡張のサーバーを、保管した秘密鍵で起動する
    sample = await startSample(baseURL, slug, secret);

    // --- 2. 運営者：審査（運営者でなければ画面は 404）---
    expect((await shop.page.goto('/ops/extensions'))!.status()).toBe(404);
    await op.page.goto('/ops/extensions');
    const review = op.page.getByTestId(`review-${slug}-1.0.0`);
    await expect(review).toContainText('互換（engine ^1.0.0）');
    await expect(review).toContainText('site.read, pages.embed');
    await review.getByRole('button', { name: '承認' }).click();
    await expectNotice(op.page, '版1.0.0を承認しました');
    await expect(review).toContainText('承認済み');

    // --- 3. 別の組織のサイトの管理者：権限に同意して導入 ---
    const site = await SiteApi.create(
      shop.page.request,
      fx.customer.org.id,
      `拡張の確認 ${rand()}`,
    );
    const draft = (await site.draft()) as unknown as { site: { subdomain: string } };
    const publicUrl = `http://${draft.site.subdomain}.sites.localhost:${port}/`;
    const extPage = `/app/${fx.customer.org.slug}/sites/${site.siteId}/extensions`;
    await shop.page.goto(`/app/${fx.customer.org.slug}/sites/${site.siteId}`);
    await new Studio(shop.page).menu('拡張');
    await expect(shop.page).toHaveURL(extPage);
    const card = shop.page.getByTestId(`catalog-${slug}`);
    await card.getByRole('button', { name: '営業カレンダーを導入' }).click();
    const consent = shop.page.getByRole('dialog', { name: '「営業カレンダー」を導入する' });
    await expect(consent).toContainText('サイトの基本情報を読む');
    await expect(consent).toContainText('公開ページにブロックを表示する');
    await consent.getByLabel('定休日').selectOption('sun');
    await consent.getByLabel('そのほかの休業日').fill('2026-12-29\n2026-12-30');
    await consent.getByLabel('カレンダーの下の注記').fill('年末年始は休業します');
    const install = consent.getByRole('button', { name: '同意して導入' });
    await expect(install).toBeDisabled();
    await consent.getByLabel('上の権限を確認し、この拡張に与えることに同意します').check();
    await snap(shop.page, 'ext-install-consent');
    await install.click();
    await expectNotice(shop.page, '「営業カレンダー」（版1.0.0）を導入しました');
    const inst = shop.page.getByTestId(`installation-${slug}`);
    await expect(inst.getByTestId('installation-status')).toHaveText('有効');
    await expect(inst.getByTestId('installation-version')).toHaveText('1.0.0');
    // 拡張には導入の知らせが届く
    await expect.poll(async () => (await sampleStatus()).length, { timeout: 30_000 }).toBe(1);
    const installationId = (await sampleStatus())[0]!.installationId;

    // --- 4. 制作スタジオ：ブロックを置き、代わりの表示を書いて公開 ---
    await shop.page.goto(`/app/${fx.customer.org.slug}/sites/${site.siteId}`);
    const studio = new Studio(shop.page);
    const add = await studio.open('追加');
    await add.getByRole('radio', { name: 'セクション', exact: true }).click();
    await add
      .getByRole('region', { name: '拡張のブロックを追加' })
      .getByRole('button', { name: /営業カレンダー/ })
      .click();
    // 足したブロックがそのまま選ばれ、設定に出る
    const editor = await studio.open('設定');
    await expect(editor).toContainText('拡張「営業カレンダー」のブロックです');
    await expect(editor).toContainText('拡張が使えないときに出します');
    await write(editor.getByLabel('本文', { exact: true }), FALLBACK);
    await studio.saved();
    expect(JSON.stringify((await site.draft()).document)).toContain(FALLBACK);
    await publishNow(shop.page.request, site);

    // 公開ページ：拡張の枠が出て、表示できた合図で代わりの表示に戻らない（10秒を超えて待つ）
    await expectPublicBlock(browser, publicUrl, 'frame');
    {
      const { ctx, page } = await openPublic(browser, publicUrl);
      const frame = page.frameLocator('iframe.site-ext-frame');
      await expect(frame.getByRole('heading', { name: '営業カレンダー' })).toBeVisible();
      await expect(frame.getByText('年末年始は休業します')).toBeVisible();
      await page.waitForTimeout(11_000);
      await expect(page.locator('iframe.site-ext-frame')).toHaveCount(1);
      await expect(page.getByText(FALLBACK)).toBeHidden();
      await snap(page, 'ext-public-block');
      await ctx.close();
    }
    // 拡張に公開イベントが届き、API でサイトを読めた（事業情報は 1.0.0 では読まない）
    await expect
      .poll(async () => (await sampleStatus())[0], { timeout: 30_000 })
      .toMatchObject({ publishedPages: 1, version: '1.0.0', hours: null });

    // 権限外の API は断られる（拡張の秘密鍵と導入の ID で SDK から呼ぶ）
    const client = new ExtensionClient({
      baseUrl: baseURL,
      extensionId: slug,
      secret,
      installationId,
    });
    expect((await client.getSite()).id).toBe(site.siteId);
    for (const call of [() => client.listFacts(), () => client.listFormSubmissions()]) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ExtensionApiError);
      expect((err as ExtensionApiError).code).toBe('permission_denied');
    }

    // --- 5. 開発者：非互換の版は提出で断られ、権限が増える 1.1.0 を提出 ---
    await dev.page.reload();
    const devCard = dev.page.getByTestId(`dev-${slug}`);
    await devCard.getByRole('button', { name: '新しい版を提出' }).click();
    const submit = dev.page.getByRole('form', { name: '営業カレンダーの新しい版を提出' });
    await submit.getByRole('textbox').fill(manifest('2.0.0', { engine: '^2.0.0' }));
    await submit.getByRole('button', { name: '審査に出す' }).click();
    await expect(dev.page.locator('.adm-alert--error')).toContainText('互換ではありません');
    await submit.getByRole('textbox').fill(manifest('1.1.0'));
    await submit.getByRole('button', { name: '審査に出す' }).click();
    await expectNotice(dev.page, '版1.1.0を審査に出しました');

    await op.page.reload();
    const review11 = op.page.getByTestId(`review-${slug}-1.1.0`);
    await expect(review11).toContainText('事業情報を読む');
    await review11.getByRole('button', { name: '承認' }).click();
    await expectNotice(op.page, '版1.1.0を承認しました');

    // --- 6. サイトの管理者：増える権限に同意して更新 → 事業情報の営業時間が出る ---
    const facts = `/api/v1/orgs/${fx.customer.org.id}/sites/${site.siteId}/facts`;
    const fact = await shop.page.request.post(facts, {
      data: {
        key: 'company.business_hours',
        category: 'company',
        label: '営業時間',
        value: '10:00〜18:00',
      },
    });
    expect(fact.status(), await fact.text()).toBe(200);
    const factId = (await fact.json()).fact.id as string;
    expect(
      (
        await shop.page.request.post(`${facts}/${factId}/review`, { data: { status: 'verified' } })
      ).ok(),
    ).toBe(true);
    await shop.page.goto(extPage);
    await expect(inst).toContainText('新しい版1.1.0があります（新しい権限を求めます）');
    await inst.getByRole('button', { name: '版1.1.0を確認して更新' }).click();
    const upd = shop.page.getByRole('dialog', { name: '版1.1.0に切り替える' });
    await expect(upd.locator('li').filter({ hasText: '事業情報を読む' })).toContainText(
      '新しく求める',
    );
    await upd.getByLabel('上の権限を確認し、この拡張に与えることに同意します').check();
    await upd.getByRole('button', { name: '版1.1.0に切り替える' }).click();
    await expectNotice(shop.page, '版1.1.0に更新しました');
    await expect(inst.getByTestId('installation-version')).toHaveText('1.1.0');
    await publishNow(shop.page.request, site);
    await expect
      .poll(async () => (await sampleStatus())[0], { timeout: 30_000 })
      .toMatchObject({ version: '1.1.0', hours: '10:00〜18:00' });
    {
      const { ctx, page } = await openPublic(browser, publicUrl);
      await expect(
        page.frameLocator('iframe.site-ext-frame').getByText('営業時間：10:00〜18:00'),
      ).toBeVisible();
      await ctx.close();
    }

    // --- 7. 運営者：問題の版を停止 → 公開ページは代わりの表示、API も止まる ---
    await op.page.reload();
    const stop = op.page.getByRole('form', { name: '「営業カレンダー」の版1.1.0の停止' });
    await stop
      .getByLabel('停止する理由（導入先と開発者に伝わります）')
      .fill('予約の受付時間が誤って表示される不具合のため');
    await stop.getByRole('button', { name: 'この版を停止' }).click();
    await op.page
      .getByRole('dialog', { name: '「営業カレンダー」の版1.1.0を停止しますか？' })
      .getByRole('button', { name: '停止する' })
      .click();
    await expectNotice(op.page, /版1\.1\.0を停止しました（導入先1サイト/);
    await expectPublicBlock(browser, publicUrl, 'fallback');
    const suspended = await client.getSite().catch((e: unknown) => e);
    expect((suspended as ExtensionApiError).code).toBe('version_suspended');

    // --- 8. サイトの管理者：動作する版（1.0.0）に戻す → 公開ページに枠が戻る ---
    await shop.page.reload();
    await expect(inst.getByTestId('installation-status')).toHaveText('運営者が停止');
    await expect(inst.getByRole('alert')).toContainText(
      '予約の受付時間が誤って表示される不具合のため',
    );
    await inst
      .getByLabel('営業カレンダーの切り替え先の版')
      .selectOption({ label: '1.0.0（前に使っていた版）' });
    await inst.getByRole('button', { name: 'この版に戻す' }).click();
    const back = shop.page.getByRole('dialog', { name: '版1.0.0に切り替える' });
    await back.getByLabel('上の権限を確認し、この拡張に与えることに同意します').check();
    await back.getByRole('button', { name: '版1.0.0に切り替える' }).click();
    await expectNotice(shop.page, '版1.0.0に戻しました');
    await expect(inst.getByTestId('installation-status')).toHaveText('有効');
    await snap(shop.page, 'ext-site-rolled-back');
    await expectPublicBlock(browser, publicUrl, 'frame');

    // --- 9. 拡張のサーバーが止まっても、公開ページは代わりの表示で配信を続ける ---
    await stopSample(sample);
    {
      const { ctx, page } = await openPublic(browser, publicUrl);
      await expect(page.getByText(FALLBACK)).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('iframe.site-ext-frame')).toHaveCount(0);
      await expect(page.locator('.site-ext--failed')).toHaveCount(1);
      await expect(page.locator('h1').first()).toBeVisible();
      await snap(page, 'ext-public-fallback');
      await ctx.close();
    }

    // --- 10. 無効化・削除：枠は出ず、拡張のアクセスも止まる ---
    await shop.page.reload();
    await inst.getByRole('button', { name: '無効にする' }).click();
    await expectNotice(shop.page, '「営業カレンダー」を無効にしました');
    await expect(inst.getByTestId('installation-status')).toHaveText('無効');
    await expectPublicBlock(browser, publicUrl, 'fallback');
    const disabled = await new ExtensionClient({
      baseUrl: baseURL,
      extensionId: slug,
      secret,
      installationId,
    })
      .getSite()
      .catch((e: unknown) => e);
    expect((disabled as ExtensionApiError).code).toBe('installation_disabled');
    await inst.getByRole('button', { name: '削除' }).click();
    await shop.page
      .getByRole('dialog', { name: '「営業カレンダー」を削除しますか？' })
      .getByRole('button', { name: '削除' })
      .click();
    await expectNotice(shop.page, '「営業カレンダー」を削除しました');
    await expect(inst).toHaveCount(0);
    await expect(shop.page.getByTestId(`catalog-${slug}`)).toBeVisible();
  } finally {
    if (sample) await stopSample(sample).catch(() => undefined);
    await dev.ctx.close();
    await op.ctx.close();
    await shop.ctx.close();
  }
});

test('拡張の画面（導入前・導入後・開発・審査）は狭い画面でも横にはみ出さず、運営者でない利用者には審査の画面を出さない', async ({
  browser,
}) => {
  const shop = await as(browser, fx.customer);
  const dev = await as(browser, fx.developer);
  const op = await as(browser, fx.operator);
  try {
    // 審査の画面に、権限が増えた版（長い文言のバッジ）と manifest を必ず出す
    const slug = `example.layout-${rand()}`;
    const reg = await dev.page.request.post(`/api/v1/orgs/${fx.developer.org.id}/extensions`, {
      data: { manifest: buildManifest({ publicUrl: SAMPLE, version: '1.0.0', extensionId: slug }) },
    });
    expect(reg.status(), await reg.text()).toBe(200);
    const { extension, version } = (await reg.json()) as {
      extension: { id: string };
      version: { id: string };
    };
    const ok = await op.page.request.post(`/api/v1/ops/extension-versions/${version.id}/review`, {
      data: { decision: 'approve' },
    });
    expect(ok.status(), await ok.text()).toBe(200);
    const next = await dev.page.request.post(
      `/api/v1/orgs/${fx.developer.org.id}/extensions/${extension.id}/versions`,
      {
        data: {
          manifest: buildManifest({ publicUrl: SAMPLE, version: '1.1.0', extensionId: slug }),
        },
      },
    );
    expect(next.status(), await next.text()).toBe(200);

    const site = await SiteApi.create(
      shop.page.request,
      fx.customer.org.id,
      `拡張の画面 ${rand()}`,
    );
    await shop.page.goto(`/app/${fx.customer.org.slug}/sites/${site.siteId}/extensions`);
    // 公式の拡張（GA4・HubSpot・Slack）はカタログの先頭に出る
    await expect(shop.page.getByRole('region', { name: '拡張のカタログ' })).toContainText(
      'Google アナリティクス 4',
    );
    await expect(shop.page.getByTestId('installations-empty')).toBeVisible();
    await expectNoHorizontalOverflow(shop.page);
    await snap(shop.page, 'ext-site-catalog', { mobile: true });

    // 導入した後（状態・権限・設定・配送の記録の表）も狭い画面で確かめる。
    // 拡張のサーバーは起動しないので、導入の知らせは送り直し待ちになる
    const install = await shop.page.request.post(
      `/api/v1/orgs/${fx.customer.org.id}/sites/${site.siteId}/extensions`,
      {
        data: {
          extensionId: extension.id,
          versionId: version.id,
          acceptedPermissions: ['site.read', 'pages.embed'],
          settings: { note: '年末年始（12月29日〜1月3日）は休業します。ご不便をおかけします。' },
        },
      },
    );
    expect(install.status(), await install.text()).toBe(200);
    const card = shop.page.getByTestId(`installation-${slug}`);
    await expect
      .poll(
        async () => {
          await shop.page.reload();
          // 配送の記録は折りたたまれている（失敗があるときだけ開く）
          await card.getByText('イベントの配送（直近10件）').click();
          return card.getByRole('table').getByText('再試行待ち').count();
        },
        { timeout: 20_000 },
      )
      .toBeGreaterThan(0);
    await card.getByText(/^与えている権限/).click();
    await expect(card.getByRole('table')).toContainText('接続できませんでした');
    await expectNoHorizontalOverflow(shop.page);
    await snap(shop.page, 'ext-site-installed', { mobile: true, fullPage: true });

    await dev.page.goto(`/app/${fx.developer.org.slug}/extensions`);
    await expect(dev.page.getByRole('heading', { name: '拡張の開発' })).toBeVisible();
    // 一覧は画面を開いた後に読み込む。読み込んだ後の表示で確かめる
    await expect(
      dev.page.getByTestId(`dev-${slug}`).getByTestId('dev-version-1.1.0'),
    ).toBeVisible();
    await expectNoHorizontalOverflow(dev.page);
    // What is wrong with a manifest, by place, in the words of the page
    const register = dev.page.getByRole('form', { name: '拡張の登録' });
    const wrong = {
      ...buildManifest({ publicUrl: SAMPLE, version: '1.2.0', extensionId: slug }),
      version: '1.2',
      description: undefined,
      blocks: [{ id: 'calendar', name: '', url: `${SAMPLE}/blocks/calendar` }],
    };
    await register.getByLabel('manifest（JSON）').fill(JSON.stringify(wrong, null, 2));
    await register.getByRole('button', { name: '登録して審査に出す' }).click();
    await expect(
      dev.page.getByRole('alert', { name: 'manifestの問題' }).getByRole('listitem'),
    ).toHaveText([
      /^version「1\.2\.3」の形で指定してください$/,
      /^description必須の項目です$/,
      /^blocks\.0\.name空にはできません$/,
    ]);
    await expectNoHorizontalOverflow(dev.page);
    await snap(dev.page, 'ext-developer-problems', { mobile: true });

    expect((await dev.page.goto('/ops/extensions'))!.status()).toBe(404);
    await op.page.goto('/ops/extensions');
    await expect(op.page.getByRole('heading', { name: '拡張の審査・停止' })).toBeVisible();
    await expect(op.page.getByTestId(`review-${slug}-1.1.0`)).toContainText(
      '版1.0.0から増えた権限',
    );
    await expectNoHorizontalOverflow(op.page);
    await snap(op.page, 'ext-ops-review', { mobile: true });
  } finally {
    await shop.ctx.close();
    await dev.ctx.close();
    await op.ctx.close();
  }
});
