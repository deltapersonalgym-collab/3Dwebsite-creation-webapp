import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Cookie,
  type Locator,
  type Page,
} from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import {
  apiSignUp,
  expectNoHorizontalOverflow,
  PASSWORD,
  SiteApi,
  snap,
  uniqueEmail,
  uploadAsset,
  withE2eDb,
} from './helpers';
import { Studio } from './studio';

// M09 の実演（R10 企業運用）：2つの組織と、編集者・承認者・公開担当の実アカウントで、
// 招待と失効、ブランドの固定、承認と承認後の再編集、監査履歴の照合、データの書き出し、組織の削除、
// 組織をまたぐ素材・版・契約情報の分離を、通常の画面と API で通す。

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const rand = () => Math.random().toString(36).slice(2, 8);
const xff = () => (test.info().project.name === 'desktop' ? '203.0.113.17' : '203.0.113.27');

interface Person {
  name: string;
  email: string;
  cookies: Cookie[];
  userId: string;
}
interface Org {
  id: string;
  slug: string;
  name: string;
  owner: Person;
}

async function newRequest(
  playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } },
  baseURL: string,
  cookies: Cookie[] = [],
) {
  // 登録の回数制限（IP ごと）に、この試験の多数の登録や再試行が当たらないよう、文書用アドレスから選ぶ
  const ip = `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
  const request = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': ip },
    storageState: { cookies, origins: [] },
  });
  return request;
}

/** 登録して組織を作る（plan: team は運営の個別契約。free は契約なし） */
async function signUp(
  playwright: Parameters<typeof newRequest>[0],
  baseURL: string,
  orgName: string,
  name: string,
  plan: 'free' | 'team',
): Promise<Org> {
  const request = await newRequest(playwright, baseURL);
  const email = uniqueEmail('r10');
  const { org } = await apiSignUp(request, orgName, { plan, email, displayName: name });
  const me = await (await request.get('/api/v1/auth/me')).json();
  const cookies = (await request.storageState()).cookies;
  await request.dispose();
  return {
    id: org.id,
    slug: org.slug,
    name: orgName,
    owner: { name, email, cookies, userId: me.user.id },
  };
}

async function invitationToken(email: string): Promise<string> {
  const body = await withE2eDb(
    async (c) =>
      (
        await c.query(
          `select body_text from email_outbox where to_address = $1 and kind = 'invitation'
           order by created_at desc limit 1`,
          [email],
        )
      ).rows[0]?.body_text as string | undefined,
  );
  const m = body?.match(/token=([A-Za-z0-9_-]+)/);
  if (!m) throw new Error(`招待メールがありません: ${email}`);
  return m[1]!;
}

async function mails(email: string, kind: string) {
  return withE2eDb(
    async (c) =>
      (
        await c.query(
          `select subject, body_text from email_outbox where to_address = $1 and kind = $2
           order by created_at desc`,
          [email, kind],
        )
      ).rows as { subject: string; body_text: string }[],
  );
}

/** 招待を受けた人が自分のアカウントを作って参加する */
async function join(
  playwright: Parameters<typeof newRequest>[0],
  baseURL: string,
  email: string,
  name: string,
): Promise<Person> {
  const request = await newRequest(playwright, baseURL);
  await apiSignUp(request, `${name}の組織`, { plan: 'free', email, displayName: name });
  const token = await invitationToken(email);
  const res = await request.post('/api/v1/invitations/accept', { data: { token } });
  expect(res.status(), await res.text()).toBe(200);
  const me = await (await request.get('/api/v1/auth/me')).json();
  const cookies = (await request.storageState()).cookies;
  await request.dispose();
  return { name, email, cookies, userId: me.user.id };
}

async function as(browser: Browser, person: Person): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': xff() },
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    ...(process.env.E2E_SHOTS ? { deviceScaleFactor: 2 } : {}),
  });
  await ctx.addCookies(person.cookies);
  const page = await ctx.newPage();
  return { ctx, page };
}

async function visit(browser: Browser, url: string) {
  const ctx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': xff() } });
  try {
    const page = await ctx.newPage();
    const res = (await page.goto(url))!;
    return { status: res.status(), text: await res.text() };
  } finally {
    await ctx.close();
  }
}

const ok = (page: Page) => page.locator('.adm-alert--ok[role="status"]');

test.describe.serial('企業運用（R10）', () => {
  test.skip(
    () => test.info().project.name !== 'desktop',
    '企業運用の流れはPCで1回通す（画面幅の確認は別の試験）',
  );

  let A: Org;
  let B: Org;
  let editor: Person;
  let editor2: Person;
  let approver: Person;
  let publisher: Person;
  let site: SiteApi;
  let assetId = '';
  let publicUrl = '';

  test.beforeAll(async ({ playwright }, testInfo) => {
    const baseURL = testInfo.project.use.baseURL!;
    A = await signUp(playwright, baseURL, `企業A ${rand()}`, '所有 花子', 'team');
    B = await signUp(playwright, baseURL, `企業B ${rand()}`, '他社 次郎', 'team');
  });

  test('招待と失効：役割ごとに招待し、取り消した招待では参加できない', async ({
    browser,
    playwright,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const { ctx, page } = await as(browser, A.owner);
    await page.goto(`/app/${A.slug}/members`);
    const emails = {
      editor: uniqueEmail('editor'),
      editor2: uniqueEmail('editor2'),
      approver: uniqueEmail('approver'),
      publisher: uniqueEmail('publisher'),
      revoked: uniqueEmail('revoked'),
    };
    const invite = async (email: string, role: string) => {
      await page.getByLabel('メールアドレス').fill(email);
      await page.locator('select[name="role"]').selectOption({ label: role });
      await page.getByRole('button', { name: '招待メールを送る' }).click();
      await expect(page.getByRole('list', { name: '招待中' })).toContainText(email);
    };
    await invite(emails.editor, '編集者');
    await invite(emails.editor2, '編集者');
    await invite(emails.approver, '承認者');
    await invite(emails.publisher, '公開担当');
    await invite(emails.revoked, '閲覧のみ');
    await page
      .getByRole('list', { name: '招待中' })
      .getByRole('listitem')
      .filter({ hasText: emails.revoked })
      .getByRole('button', { name: '取り消す' })
      .click();
    await expect(page.getByRole('list', { name: '招待中' })).not.toContainText(emails.revoked);
    await snap(page, 'm09-members-invited', { fullPage: true });

    editor = await join(playwright, baseURL!, emails.editor, '編集 一郎');
    editor2 = await join(playwright, baseURL!, emails.editor2, '編集 二郎');
    approver = await join(playwright, baseURL!, emails.approver, '承認 三郎');
    publisher = await join(playwright, baseURL!, emails.publisher, '公開 四郎');

    // 取り消した招待のトークンでは参加できない
    const request = await newRequest(playwright, baseURL!);
    await apiSignUp(request, '失効の確認', { plan: 'free', email: emails.revoked });
    const revoked = await request.post('/api/v1/invitations/accept', {
      data: { token: await invitationToken(emails.revoked) },
    });
    expect(revoked.status()).toBe(400);
    expect((await request.get(`/api/v1/orgs/${A.id}/sites`)).status()).toBe(404);
    await request.dispose();

    await page.reload();
    for (const p of [editor, editor2, approver, publisher])
      await expect(page.getByRole('cell', { name: p.email })).toBeVisible();
    await ctx.close();

    // 所有者がサイトと素材を用意する
    const owner = await newRequest(playwright, baseURL!, A.owner.cookies);
    site = await SiteApi.create(owner, A.id, '企業Aの製品サイト');
    assetId = (
      await uploadAsset(owner, baseURL!, A.id, {
        name: 'logo.png',
        mimeType: 'image/png',
        buffer: PNG,
      })
    ).id;
    await owner.dispose();
  });

  test('ブランドの固定：所有者が固定すると、編集者は色・書体・ロゴ・アイコンを変えられない（角丸は変えられる）', async ({
    browser,
    playwright,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    // 編集者は固定できない
    const ed = await newRequest(playwright, baseURL!, editor.cookies);
    const denied = await ed.put(`/api/v1/orgs/${A.id}/sites/${site.siteId}/brand-lock`, {
      data: { locked: true },
    });
    expect(denied.status()).toBe(403);

    const { ctx, page } = await as(browser, A.owner);
    await page.goto(`/app/${A.slug}/sites/${site.siteId}`);
    await new Studio(page).open('デザイン');
    // 切り替えはサーバーの応答の後に反映する（失敗したら元のまま）
    const lock = page.getByRole('switch', { name: '色・書体・ロゴ・アイコンを固定' });
    await lock.click();
    await expect(lock).toBeChecked();
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: '固定中です。解除するまで、編集でも提案でも変わりません。' }),
    ).toBeVisible();
    await expect(page.getByLabel('主色', { exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'サイトのアイコン: 自動' })).toBeDisabled();
    await expect(page.getByRole('spinbutton', { name: '角の丸み' })).toBeEnabled();
    // Only what can still be changed keeps its box
    const box = (field: Locator) => page.locator('.vx-color, .vx-num').filter({ has: field });
    const none = ['background-color', 'rgba(0, 0, 0, 0)'] as const;
    await expect(box(page.getByLabel('主色', { exact: true }))).toHaveCSS(...none);
    await expect(box(page.getByRole('spinbutton', { name: '角の丸み' }))).not.toHaveCSS(...none);
    await snap(page, 'm09-brand-locked');
    await ctx.close();

    // 編集者の画面：固定中の案内と、操作できない色の入力
    const e = await as(browser, editor);
    await e.page.goto(`/app/${A.slug}/sites/${site.siteId}`);
    await new Studio(e.page).open('デザイン');
    await expect(e.page.getByTestId('brand-lock')).toContainText(
      '所有者か管理者に固定の解除を頼んでください',
    );
    await expect(
      e.page.getByRole('switch', { name: '色・書体・ロゴ・アイコンを固定' }),
    ).toHaveCount(0);
    await expect(e.page.getByLabel('主色', { exact: true })).toBeDisabled();
    await e.ctx.close();

    // API でも断る（手動・取り消し・復元のどの経路でも同じ判定）
    const edSite = new SiteApi(ed, A.id, site.siteId);
    await edSite.draft();
    const color = await ed.post(`/api/v1/orgs/${A.id}/sites/${site.siteId}/edits`, {
      data: {
        baseRevisionId: edSite.head,
        ops: [{ op: 'update_theme', changes: { colors: { primary: '#ff0000' } } }],
      },
    });
    expect(color.status()).toBe(409);
    expect((await color.json()).error.code).toBe('brand_locked');
    await edSite.edit([{ op: 'update_theme', changes: { radius: 6 } }]);
    await ed.dispose();
  });

  test('承認：依頼 → 承認待ちは公開できない → 承認 → 公開。承認者・公開担当・版が履歴に残る', async ({
    browser,
    playwright,
    baseURL,
  }) => {
    test.setTimeout(150_000);
    // 所有者が組織の設定で、公開に承認を必須にする
    const o = await as(browser, A.owner);
    await o.page.goto(`/app/${A.slug}/settings`);
    await o.page.getByTestId('require-approval').click();
    await expect(ok(o.page)).toHaveText('公開に承認を必須にしました');
    await expect(o.page.getByTestId('require-approval')).toBeChecked();
    await o.ctx.close();

    // 編集者が見出しを直し、公開の画面から承認を依頼する
    const ed = await newRequest(playwright, baseURL!, editor.cookies);
    const edSite = new SiteApi(ed, A.id, site.siteId);
    await edSite.draft();
    await edSite.edit([{ op: 'update_meta', changes: { name: '企業A春の新製品' } }]);
    const rev = (await edSite.draft()).revision;
    const e = await as(browser, editor);
    await e.page.goto(`/app/${A.slug}/sites/${site.siteId}/publish`);
    await expect(e.page.getByTestId('review-status')).toContainText('承認の依頼なし');
    await e.page.getByLabel('承認者への伝言（任意）').fill('春の新製品の名前に変えました');
    await e.page.getByRole('button', { name: 'この版の承認を依頼する' }).click();
    await expect(e.page.getByTestId('review-status')).toContainText('承認待ち');
    await snap(e.page, 'm09-review-requested');
    await e.ctx.close();
    await expect
      .poll(async () => (await mails(approver.email, 'review.requested')).length)
      .toBeGreaterThan(0);
    expect((await mails(approver.email, 'review.requested'))[0]!.body_text).toContain(
      '春の新製品の名前に変えました',
    );

    // 公開担当：承認待ちの版は公開できない（画面のボタンも API も）
    const p = await as(browser, publisher);
    await p.page.goto(`/app/${A.slug}/sites/${site.siteId}/publish`);
    await expect(p.page.getByTestId('approval-required')).toHaveText(
      'この版は承認待ちです。承認されると公開できます。',
    );
    await expect(p.page.getByRole('button', { name: '公開する', exact: true })).toBeDisabled();
    const early = await p.page.request.post(
      `/api/v1/orgs/${A.id}/sites/${site.siteId}/publications`,
      { data: { requestId: `r10_${rand()}${rand()}`, revisionId: rev.id } },
    );
    expect(early.status()).toBe(409);
    expect((await early.json()).error.code).toBe('approval_required');

    // 承認者：承認待ちの一覧から開いて承認する。自分の依頼でない版だけ承認できる
    const a = await as(browser, approver);
    await a.page.goto(`/app/${A.slug}`);
    await a.page.getByRole('link', { name: '承認待ち（1）' }).click();
    await expect(a.page.getByTestId('pending-reviews')).toContainText(
      '春の新製品の名前に変えました',
    );
    await snap(a.page, 'm09-reviews-inbox');
    await a.page.getByRole('link', { name: '確認する' }).click();
    await a.page.waitForURL(`**/sites/${site.siteId}/publish#review`);
    await a.page.getByLabel('コメント（差し戻しは必須）').fill('確認しました');
    await a.page.getByRole('button', { name: '承認する' }).click();
    await expect(a.page.getByTestId('review-status')).toContainText('承認済み');
    await expect(a.page.getByTestId('review-status')).toContainText('承認 三郎');
    await a.ctx.close();
    await expect
      .poll(async () => (await mails(publisher.email, 'review.approved')).length)
      .toBeGreaterThan(0);

    // 公開担当が公開する。公開履歴に承認者・依頼者・公開者が並ぶ
    await p.page.reload();
    await expect(p.page.getByTestId('approval-required')).toHaveCount(0);
    await p.page.getByRole('button', { name: '公開する', exact: true }).click();
    await expect(p.page.getByTestId('live-status')).toContainText('配信中：公開 #1', {
      timeout: 30_000,
    });
    await expect(p.page.getByTestId('publication-1-approval')).toHaveText(
      '承認：承認 三郎（依頼：編集 一郎）',
    );
    await expect(p.page.getByTestId('publication-1')).toContainText('公開：公開 四郎');
    publicUrl = (await p.page.getByTestId('public-url').getAttribute('href'))!;
    await snap(p.page, 'm09-published-with-approval', { fullPage: true });
    await p.ctx.close();
    await ed.dispose();
  });

  test('承認の後の再編集：承認は無効になり、古い版も新しい版も承認なしでは公開できない', async ({
    browser,
    playwright,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const ed = await newRequest(playwright, baseURL!, editor2.cookies);
    const edSite = new SiteApi(ed, A.id, site.siteId);
    await edSite.draft();
    // 承認を依頼して承認される
    const approvedRev = (await edSite.draft()).revision;
    await edSite.edit([{ op: 'update_meta', changes: { name: '企業A承認済みの版' } }]);
    const rev2 = (await edSite.draft()).revision;
    expect(rev2.number).toBeGreaterThan(approvedRev.number);
    const req = await ed.post(`/api/v1/orgs/${A.id}/sites/${site.siteId}/reviews`, {
      data: { revisionId: rev2.id },
    });
    expect(req.status()).toBe(201);
    const { review } = await req.json();
    const ap = await newRequest(playwright, baseURL!, approver.cookies);
    const decided = await ap.post(
      `/api/v1/orgs/${A.id}/sites/${site.siteId}/reviews/${review.id}/decision`,
      { data: { decision: 'approve' } },
    );
    expect(decided.status()).toBe(200);

    // 承認の後に別の編集者が直す
    await edSite.edit([{ op: 'update_meta', changes: { name: '企業A承認後に直した版' } }]);
    const rev3 = (await edSite.draft()).revision;

    const pub = await newRequest(playwright, baseURL!, publisher.cookies);
    const base = `/api/v1/orgs/${A.id}/sites/${site.siteId}`;
    const stale = await pub.post(`${base}/publications`, {
      data: { requestId: `r10_${rand()}${rand()}`, revisionId: rev2.id },
    });
    expect(stale.status()).toBe(409);
    expect((await stale.json()).error.code).toBe('revision_conflict');
    const fresh = await pub.post(`${base}/publications`, {
      data: { requestId: `r10_${rand()}${rand()}`, revisionId: rev3.id },
    });
    expect(fresh.status()).toBe(409);
    expect((await fresh.json()).error.code).toBe('approval_required');
    const summary = await (await pub.get(`${base}/reviews`)).json();
    expect(summary.history.find((r: { id: string }) => r.id === review.id).status).toBe(
      'superseded',
    );

    const { ctx, page } = await as(browser, publisher);
    await page.goto(`/app/${A.slug}/sites/${site.siteId}/publish`);
    await expect(page.getByTestId('review-status')).toContainText('承認の依頼なし');
    await page.getByText(/承認の履歴/).click();
    await expect(page.getByRole('list', { name: '承認の履歴' })).toContainText(
      '無効（承認後に変更あり）',
    );
    await expect(page.getByTestId('approval-required')).toHaveText(
      'この版は承認されていません。承認を依頼してください。',
    );
    await snap(page, 'm09-approval-superseded', { fullPage: true });
    // 配信中の公開版は承認された版のまま
    expect((await visit(browser, publicUrl)).text).toContain('企業A春の新製品');
    await ctx.close();
    await Promise.all([ed.dispose(), ap.dispose(), pub.dispose()]);
  });

  test('監査履歴：担当者・版・時刻で照合でき、CSV に書き出せる。編集者は見られない', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const { ctx, page } = await as(browser, A.owner);
    await page.goto(`/app/${A.slug}/audit`);
    // The name that the site has now, from the last edit above
    await page.getByLabel('サイト').selectOption({ label: '企業A承認後に直した版' });
    await page.getByLabel('分類').selectOption({ label: '承認' });
    const table = page.getByTestId('audit-table');
    await expect(table).toContainText('公開の承認を依頼');
    await expect(table).toContainText('公開を承認');
    const approve = table.getByRole('row').filter({ hasText: '公開を承認' }).first();
    await expect(approve).toContainText('承認 三郎');
    await expect(approve).toContainText(approver.email);
    await expect(approve).toContainText(/版\d+/);
    await snap(page, 'm09-audit', { fullPage: true });

    await page.getByLabel('分類').selectOption({ label: '公開' });
    await expect(table).toContainText('公開を実行');
    await expect(table.getByRole('row').filter({ hasText: '公開を実行' }).first()).toContainText(
      '公開 四郎',
    );
    await page.getByLabel('分類').selectOption({ label: 'ブランド' });
    await expect(table).toContainText('ブランドを固定');

    const csvHref = (await page.getByTestId('audit-csv').getAttribute('href'))!;
    expect(csvHref).toContain('category=brand');
    await page.getByLabel('分類').selectOption({ label: 'すべて' });
    await page.getByLabel('サイト').selectOption({ label: 'すべて' });
    await expect(table).toContainText('招待から参加');
    const download = page.waitForEvent('download');
    await page.getByTestId('audit-csv').click();
    const file = await download;
    const csv = (
      await file.createReadStream().then(async (s) => {
        const chunks: Buffer[] = [];
        for await (const c of s) chunks.push(c as Buffer);
        return Buffer.concat(chunks);
      })
    ).toString('utf8');
    expect(csv.startsWith('﻿日時（日本時間）,担当者')).toBe(true);
    expect(csv).toContain('公開を承認');
    expect(csv).toContain('承認 三郎');
    expect(csv).toContain('招待から参加');
    await ctx.close();

    // 編集者には監査履歴のメニューがなく、開いても 404・API は 403
    const e = await as(browser, editor);
    await e.page.goto(`/app/${A.slug}`);
    await expect(e.page.getByRole('link', { name: '監査履歴' })).toHaveCount(0);
    const res = await e.page.goto(`/app/${A.slug}/audit`);
    expect(res!.status()).toBe(404);
    expect((await e.page.request.get(`/api/v1/orgs/${A.id}/audit-events`)).status()).toBe(403);
    await e.ctx.close();
  });

  test('監査履歴：条件を続けて変えても、遅れて届いた前の条件の結果で表示を上書きしない', async ({
    browser,
  }) => {
    const { ctx, page } = await as(browser, A.owner);
    await page.goto(`/app/${A.slug}/audit`);
    const table = page.getByTestId('audit-table');
    await expect(table).toContainText('招待から参加');
    // サイトで絞った読み込みだけを遅らせる（先に選んだ条件の応答が、後の条件の応答より遅れて届く）
    let delayed = 0;
    await page.route('**/audit-events?**', async (route) => {
      if (new URL(route.request().url()).searchParams.get('siteId')) {
        delayed += 1;
        await new Promise((r) => setTimeout(r, 1_500));
      }
      await route.continue();
    });
    const slow = page.waitForResponse(
      (r) => r.url().includes('/audit-events?') && new URL(r.url()).searchParams.has('siteId'),
    );
    await page.getByLabel('サイト').selectOption({ label: '企業A承認後に直した版' });
    await page.getByLabel('サイト').selectOption({ label: 'すべて' });
    await expect(table).toContainText('招待から参加');
    await slow;
    expect(delayed).toBe(1);
    // 遅れた応答が届いた後も、最後に選んだ条件（すべてのサイト）の結果のまま
    await page.waitForTimeout(300);
    await expect(table).toContainText('招待から参加');
    await expect(page.getByLabel('サイト')).toHaveValue('');
    await ctx.close();
  });

  test('データの書き出し：所有者が依頼し、完了のメールの後に ZIP を取り出せる。他組織からは取り出せない', async ({
    browser,
    playwright,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const { ctx, page } = await as(browser, A.owner);
    await page.goto(`/app/${A.slug}/settings`);
    // 個別の契約中の組織は削除を申請できない（理由を示す）
    await expect(page.getByRole('region', { name: '組織の削除' })).toContainText(
      '個別の契約中です',
    );
    await page.getByRole('button', { name: 'データを書き出す' }).click();
    await expect(ok(page)).toHaveText('書き出しを受け付けました。完了したらメールでお知らせします');
    await expect(page.getByTestId('exports')).toContainText('ダウンロードできます', {
      timeout: 60_000,
    });
    await expect
      .poll(async () => (await mails(A.owner.email, 'org.export.ready')).length)
      .toBeGreaterThan(0);
    await snap(page, 'm09-export-ready', { fullPage: true });

    const link = page.getByTestId('export-part').first();
    const href = (await link.getAttribute('href'))!;
    const download = page.waitForEvent('download');
    await link.click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`^${A.slug}-export-.*-part-1\\.zip$`));
    const chunks: Buffer[] = [];
    for await (const c of await file.createReadStream()) chunks.push(c as Buffer);
    const zip = unzipSync(new Uint8Array(Buffer.concat(chunks)));
    const manifest = JSON.parse(strFromU8(zip['manifest.json']!));
    expect(manifest).toMatchObject({
      format: 'voxigon-org-export',
      organization: { id: A.id },
      counts: { sites: 1, assets: 1 },
    });
    expect(Object.keys(zip)).toEqual(
      expect.arrayContaining(['organization.json', 'audit-events.jsonl', 'README.txt']),
    );
    const assetFile = Object.keys(zip).find((k) => k.startsWith(`assets/${assetId}-`));
    expect(assetFile).toBeDefined();
    expect(Buffer.from(zip[assetFile!]!).equals(PNG)).toBe(true);
    const reviews = JSON.parse(
      strFromU8(zip[`sites/${await siteSlug(site.siteId)}/reviews.json`]!),
    );
    expect(reviews.map((r: { status: string }) => r.status)).toEqual(
      expect.arrayContaining(['approved', 'superseded']),
    );
    await ctx.close();

    // ほかの組織の所有者・同じ組織の編集者・ログインしていない人は取り出せない
    const other = await newRequest(playwright, baseURL!, B.owner.cookies);
    expect((await other.get(href)).status()).toBe(404);
    const ed = await newRequest(playwright, baseURL!, editor.cookies);
    expect((await ed.get(href)).status()).toBe(403);
    const anon = await newRequest(playwright, baseURL!);
    expect((await anon.get(href)).status()).toBe(401);
    await Promise.all([other.dispose(), ed.dispose(), anon.dispose()]);
  });

  test('組織の分離：他組織の素材・版・公開・契約・監査・書き出しは見えない（存在も明かさない）', async ({
    playwright,
    baseURL,
  }) => {
    const other = await newRequest(playwright, baseURL!, B.owner.cookies);
    const base = `/api/v1/orgs/${A.id}`;
    const draft = await withE2eDb(
      async (c) =>
        (await c.query('select draft_revision_id as id from sites where id = $1', [site.siteId]))
          .rows[0].id as string,
    );
    for (const path of [
      `${base}/sites`,
      `${base}/sites/${site.siteId}`,
      `${base}/sites/${site.siteId}/revisions`,
      `${base}/sites/${site.siteId}/revisions/${draft}`,
      `${base}/sites/${site.siteId}/publications`,
      `${base}/sites/${site.siteId}/reviews`,
      `${base}/assets`,
      `${base}/assets/${assetId}`,
      `${base}/billing`,
      `${base}/audit-events`,
      `${base}/exports`,
      `${base}/reviews`,
    ]) {
      const res = await other.get(path);
      expect(res.status(), path).toBe(404);
    }
    // 自分の組織の ID で他組織のサイト・素材を指しても見えない
    const own = `/api/v1/orgs/${B.id}`;
    expect((await other.get(`${own}/sites/${site.siteId}`)).status()).toBe(404);
    expect((await other.get(`${own}/assets/${assetId}`)).status()).toBe(404);
    // B の監査履歴に A の記録は混ざらない
    const audit = await (await other.get(`${own}/audit-events?limit=200`)).json();
    expect(JSON.stringify(audit)).not.toContain(A.id);
    expect(JSON.stringify(audit)).not.toContain('承認 三郎');
    await other.dispose();
  });

  test('アーカイブ：公開担当は一覧でアーカイブして元に戻せる。編集者には、どちらの操作も出さない', async ({
    browser,
    playwright,
    baseURL,
  }) => {
    const name = `春の展示 ${rand()}`;
    const request = await newRequest(playwright, baseURL!, A.owner.cookies);
    await SiteApi.create(request, A.id, name);
    await request.dispose();
    const home = `/app/${A.slug}`;
    const heading = (page: Page) => page.locator('summary', { hasText: 'アーカイブしたサイト' });

    const e = await as(browser, editor);
    await e.page.goto(home);
    await e.page.getByRole('button', { name: `${name}の操作` }).click();
    await expect(e.page.getByRole('menuitem', { name: 'プレビュー' })).toBeVisible();
    await expect(e.page.getByRole('menuitem', { name: 'アーカイブ' })).toHaveCount(0);

    const p = await as(browser, publisher);
    await p.page.goto(home);
    await p.page.getByRole('button', { name: `${name}の操作` }).click();
    await p.page.getByRole('menuitem', { name: 'アーカイブ' }).click();
    await expect(p.page.getByText(`「${name}」をアーカイブしました`)).toBeVisible();

    await e.page.goto(home);
    await heading(e.page).click();
    await expect(e.page.getByTestId('archived-sites')).toContainText(name);
    await expect(e.page.getByRole('button', { name: `${name}を元に戻す` })).toHaveCount(0);
    await e.ctx.close();

    await p.page.goto(home);
    await heading(p.page).click();
    await p.page.getByRole('button', { name: `${name}を元に戻す` }).click();
    await expect(p.page.getByRole('button', { name: `${name}の操作` })).toBeVisible();
    await p.ctx.close();
  });

  test('組織の削除：所有者だけが申請でき、猶予の間は閲覧のみ・公開停止、取り消せる。猶予の後に削除される', async ({
    browser,
    playwright,
    baseURL,
  }) => {
    test.setTimeout(150_000);
    // 契約のない組織（削除の対象）。メンバーと公開中のサイトを用意する
    const C = await signUp(playwright, baseURL!, `削除する組織 ${rand()}`, '削除 五郎', 'free');
    const owner = await newRequest(playwright, baseURL!, C.owner.cookies);
    const cEmail = uniqueEmail('c-admin');
    expect(
      (
        await owner.post(`/api/v1/orgs/${C.id}/invitations`, {
          data: { email: cEmail, role: 'admin' },
        })
      ).status(),
    ).toBe(200);
    const admin = await join(playwright, baseURL!, cEmail, '管理 六郎');
    const cSite = await SiteApi.create(owner, C.id, '削除される公開サイト');
    const pub = await owner.post(`/api/v1/orgs/${C.id}/sites/${cSite.siteId}/publications`, {
      data: { requestId: `r10_${rand()}${rand()}`, revisionId: cSite.head },
    });
    expect(pub.status()).toBe(202);
    const settings = await (
      await owner.get(`/api/v1/orgs/${C.id}/sites/${cSite.siteId}/publish-settings`)
    ).json();
    const cUrl = settings.subdomainUrl as string;
    await expect
      .poll(async () => (await visit(browser, cUrl)).status, { timeout: 30_000 })
      .toBe(200);

    // 管理者は申請できない（所有者だけ）
    const ad = await newRequest(playwright, baseURL!, admin.cookies);
    const notOwner = await ad.post(`/api/v1/orgs/${C.id}/deletion`, {
      data: { password: PASSWORD, confirmName: C.name },
    });
    expect(notOwner.status()).toBe(403);

    const { ctx, page } = await as(browser, C.owner);
    await page.goto(`/app/${C.slug}/settings`);
    const region = page.getByRole('region', { name: '組織の削除' });
    await region.getByLabel(/確認のため組織名/).fill(C.name);
    await region.getByLabel('パスワード').fill('wrong-password-000');
    await region.getByRole('button', { name: '組織の削除を申請する' }).click();
    await expect(region.getByRole('alert')).toHaveText('パスワードが違います');
    await region.getByLabel('パスワード').fill(PASSWORD);
    await region.getByRole('button', { name: '組織の削除を申請する' }).click();
    await expect(page.getByTestId('deletion-scheduled')).toBeVisible();
    await expect(page.getByTestId('contract-banner')).toContainText('削除されます');
    await snap(page, 'm09-deletion-scheduled', { fullPage: true });
    await expect
      .poll(async () => (await mails(cEmail, 'org.deletion.requested')).length)
      .toBeGreaterThan(0);

    // 猶予の間：公開サイトは 410、編集は理由付きで断る、閲覧・書き出しはできる
    await expect
      .poll(async () => (await visit(browser, cUrl)).status, { timeout: 15_000 })
      .toBe(410);
    const edit = await ad.post(`/api/v1/orgs/${C.id}/sites/${cSite.siteId}/edits`, {
      data: { baseRevisionId: cSite.head, ops: [{ op: 'update_meta', changes: { name: 'x' } }] },
    });
    expect(edit.status()).toBe(409);
    expect((await edit.json()).error.code).toBe('org_deletion_scheduled');
    expect((await ad.get(`/api/v1/orgs/${C.id}/sites/${cSite.siteId}`)).status()).toBe(200);
    expect((await ad.delete(`/api/v1/orgs/${C.id}/deletion`)).status()).toBe(403);

    // 所有者が取り消すと元に戻る
    await page.getByRole('button', { name: '削除を取り消す' }).click();
    await expect(page.getByTestId('deletion-scheduled')).toHaveCount(0);
    await expect(page.getByTestId('contract-banner')).toHaveCount(0);
    await expect
      .poll(async () => (await visit(browser, cUrl)).status, { timeout: 15_000 })
      .toBe(200);

    // もう一度申請し、猶予が過ぎたことにして削除のジョブを動かす
    const again = await owner.post(`/api/v1/orgs/${C.id}/deletion`, {
      data: { password: PASSWORD, confirmName: C.name },
    });
    expect(again.status()).toBe(200);
    const past = new Date(Date.now() - 60_000).toISOString();
    await withE2eDb(async (c) => {
      await c.query('update organizations set deletion_scheduled_for = $2 where id = $1', [
        C.id,
        past,
      ]);
      await c.query(
        `update jobs set run_at = now(), payload = jsonb_set(payload, '{scheduledFor}', to_jsonb($2::text))
         where type = 'org.delete' and payload->>'orgId' = $1 and status = 'queued'`,
        [C.id, past],
      );
    });
    await expect
      .poll(
        async () =>
          withE2eDb(
            async (c) =>
              (await c.query('select count(*)::int as n from organizations where id = $1', [C.id]))
                .rows[0].n as number,
          ),
        { timeout: 30_000 },
      )
      .toBe(0);
    const left = await withE2eDb(async (c) => ({
      sites: (await c.query('select count(*)::int as n from sites where org_id = $1', [C.id]))
        .rows[0].n as number,
      audit: (
        await c.query('select count(*)::int as n from audit_events where org_id = $1', [C.id])
      ).rows[0].n as number,
      deleted: (
        await c.query(
          `select count(*)::int as n from audit_events where action = 'org.deleted' and target_id = $1`,
          [C.id],
        )
      ).rows[0].n as number,
      users: (
        await c.query('select count(*)::int as n from users where id = any($1::uuid[])', [
          [C.owner.userId, admin.userId],
        ])
      ).rows[0].n as number,
    }));
    expect(left).toEqual({ sites: 0, audit: 0, deleted: 1, users: 2 });
    expect((await mails(C.owner.email, 'org.deleted')).length).toBe(1);
    // 公開サイトのホスト名は短い間（PUBLIC_HOST_CACHE_MS）覚えているので、待って確かめる
    await expect
      .poll(async () => (await visit(browser, cUrl)).status, { timeout: 15_000 })
      .toBe(404);
    // 管理者だった人は自分の組織で使い続けられる
    const me = await ad.get('/api/v1/auth/me');
    expect(me.status()).toBe(200);
    await ctx.close();
    await Promise.all([owner.dispose(), ad.dispose()]);
  });
});

async function siteSlug(siteId: string) {
  return withE2eDb(
    async (c) =>
      (await c.query('select slug from sites where id = $1', [siteId])).rows[0].slug as string,
  );
}

test('組織の設定・監査履歴・承認待ち・公開の承認の画面は幅390pxでも横にはみ出さない', async ({
  page,
  playwright,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'mobile-390', 'PC は上の試験で確かめる');
  test.setTimeout(90_000);
  const org = await signUp(playwright, baseURL!, `幅の確認 ${rand()}`, '幅 七郎', 'team');
  const request = await newRequest(playwright, baseURL!, org.owner.cookies);
  const s = await SiteApi.create(request, org.id, '幅の確認サイト');
  await request.patch(`/api/v1/orgs/${org.id}`, { data: { requirePublishApproval: true } });
  await request.post(`/api/v1/orgs/${org.id}/sites/${s.siteId}/reviews`, {
    data: { revisionId: s.head, note: '幅の確認' },
  });
  await request.dispose();
  await page.context().addCookies(org.owner.cookies);
  for (const path of [
    `/app/${org.slug}/settings`,
    `/app/${org.slug}/audit`,
    `/app/${org.slug}/reviews`,
    `/app/${org.slug}/sites/${s.siteId}/publish`,
  ]) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    if (path.endsWith('/publish')) await expect(page.getByTestId('review-panel')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
  await page.goto(`/app/${org.slug}/settings`);
  await snap(page, 'm09-settings', { mobile: true, fullPage: true });
  await page.goto(`/app/${org.slug}/sites/${s.siteId}/publish`);
  await expect(page.getByTestId('review-panel')).toBeVisible();
  await snap(page, 'm09-review-panel', { mobile: true, fullPage: true });
});
