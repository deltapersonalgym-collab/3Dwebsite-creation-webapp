import { expect, test, type Browser, type Page } from '@playwright/test';
import { openTemplate, Studio } from './studio';

// M02 の実演：2組織で別サイトを作成し、保存・再読込・編集競合・組織間分離を確認する。
// あわせて R02 の CMS 部分（モバイルのみの並び替え、事例ページ追加、取り消し、2タブ編集）を通常のUIで操作する。

const PASSWORD = 'correct-horse-battery-9';

function uniqueEmail(tag: string) {
  return `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

async function signUp(page: Page, orgName: string): Promise<string> {
  await page.goto('/signup');
  await page.getByLabel('お名前').fill('試験 太郎');
  await page.getByLabel('会社・団体名').fill(orgName);
  await page.getByLabel('メールアドレス').fill(uniqueEmail('cms'));
  await page.getByLabel('パスワード（10文字以上）').fill(PASSWORD);
  await page.getByRole('button', { name: 'アカウントを作成' }).click();
  await page.waitForURL(/\/app\/[^/]+$/);
  return new URL(page.url()).pathname.split('/')[2]!;
}

async function createSite(page: Page, name: string): Promise<{ url: string; siteId: string }> {
  const start = await openTemplate(page);
  await start.getByLabel('サイト名').fill(name);
  await start.getByRole('button', { name: 'サイトを作成' }).click();
  await page.waitForURL(/\/sites\/[^/]+$/);
  await expect(page.getByTestId('preview')).toBeVisible();
  const url = page.url();
  return { url, siteId: new URL(url).pathname.split('/').at(-1)! };
}

const preview = (page: Page) => new Studio(page).preview;
const status = (page: Page) => new Studio(page).ok;
const revision = (page: Page, n: number) => new Studio(page).revision(n);

async function editHero(page: Page, field: string, value: string) {
  await new Studio(page).editSection(0, field, value);
}

test('制作スタジオ：保存・再読込・スマホのみ並び替え・ページ追加・取り消し・履歴', async ({
  page,
}) => {
  const studio = new Studio(page);
  await signUp(page, 'ヒカリ照明（試験）');
  await createSite(page, 'ヒカリ照明 製品サイト');
  await revision(page, 1);

  // 見出しの部分編集 → 保存 → 再読込しても残る
  await editHero(page, '見出し', 'ひかりを、かたちに。');
  await revision(page, 2);
  await studio.saved();
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('ひかりを、かたちに。');
  await page.reload();
  await revision(page, 2);
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('ひかりを、かたちに。');

  // 本文セクションを追加し、見出しを付ける
  await studio.addSection('本文', '縦に積む');
  await revision(page, 3);
  await studio.editSection(1, '見出し', '施工事例のご紹介');
  await revision(page, 4);

  // スマホのみ、本文セクションを先頭へ（PCの順序は変えない）
  await studio.sectionAction(1, 'スマホのみ先頭へ');
  await revision(page, 5);
  await expect(studio.section(1).getByText('スマホで先頭')).toBeVisible();
  const heroBox = () => preview(page).locator('section').first().boundingBox();
  const textBox = () =>
    preview(page).locator('section', { hasText: '施工事例のご紹介' }).boundingBox();
  await studio.closeSheets();
  await studio.device('PC');
  expect((await heroBox())!.y).toBeLessThan((await textBox())!.y);
  await studio.device('スマホ');
  expect((await textBox())!.y).toBeLessThan((await heroBox())!.y);

  // 事例ページを追加 → ナビゲーションにも出る
  await studio.addPage({ title: '施工事例', slug: 'cases', kind: 'case' });
  await revision(page, 6);
  await expect(studio.pageButton('施工事例', 'cases')).toBeVisible();
  // On phones the site's navigation waits behind its menu button
  await studio.device('PC');
  await expect(preview(page).getByRole('navigation', { name: 'サイト内' })).toContainText(
    '施工事例',
  );

  // 直前の変更（ページ追加）だけを取り消す。ほかの変更は残る
  await studio.undo();
  await revision(page, 7);
  await studio.open('構成');
  await expect(studio.pageButton('施工事例', 'cases')).toHaveCount(0);
  await expect(studio.section(1).getByText('スマホで先頭')).toBeVisible();

  // 再読込（サーバーから取り直し）後も整合
  await page.reload();
  await revision(page, 7);
  await studio.open('構成');
  await expect(studio.pageButton('施工事例', 'cases')).toHaveCount(0);
  await expect(studio.section(1)).toContainText('スマホで先頭');
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('ひかりを、かたちに。');

  // 履歴：差分の表示と、版2への復元
  await studio.open('履歴');
  const history = page.getByLabel('版の履歴');
  await expect(history.locator(':scope > li')).toHaveCount(7);
  const v6 = history.locator(':scope > li').filter({ has: page.getByText('版6', { exact: true }) });
  await expect(v6).toContainText('取り消し済み');
  const v2 = history.locator(':scope > li').filter({ has: page.getByText('版2', { exact: true }) });
  await v2.getByRole('button', { name: /版2/ }).first().click();
  await expect(v2.getByRole('list', { name: '版2で変わったところ' })).toContainText('見出し');
  await v2.getByRole('button', { name: '版2の操作' }).click();
  await page.getByRole('menuitem', { name: 'この版に戻す' }).click();
  await expect(status(page)).toContainText('版2を復元しました');
  await revision(page, 8);
  await studio.open('構成');
  await expect(studio.sections.locator(':scope > li')).toHaveCount(1);
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('ひかりを、かたちに。');
});

test('2タブから同じ版を編集すると競合を示し、両方を残すか、最新の読み込みかを選べる', async ({
  page,
  context,
}) => {
  await signUp(page, '二重編集テスト社');
  const { url } = await createSite(page, '競合確認サイト');
  const tabB = await context.newPage();
  await tabB.goto(url);
  await revision(tabB, 1);

  await editHero(page, '見出し', 'タブAの見出し');
  await revision(page, 2);

  // タブBは古い版（版1）を基準に別の項目を保存 → 競合
  await editHero(tabB, 'サブ見出し', 'タブBの説明');
  const conflictB = new Studio(tabB).conflict;
  await expect(conflictB).toContainText('ほかの画面の変更が先に保存されました');
  await revision(tabB, 1);
  await conflictB.getByRole('button', { name: '両方を残す' }).click();
  await expect(status(tabB)).toContainText('最新の内容に重ねて保存しました');
  await revision(tabB, 3);
  await expect(preview(tabB).getByRole('heading', { level: 1 })).toHaveText('タブAの見出し');
  await expect(preview(tabB)).toContainText('タブBの説明');

  // タブAは版2のまま → 競合 → 最新を読み込むと両方の変更が見える
  await editHero(page, '見出し', 'タブAの見出し（改）');
  const conflictA = new Studio(page).conflict;
  await expect(conflictA).toBeVisible();
  await conflictA.getByRole('button', { name: '自分の変更を捨てる' }).click();
  await expect(conflictA).toHaveCount(0);
  await revision(page, 3);
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('タブAの見出し');
  await expect(preview(page)).toContainText('タブBの説明');
});

test('what is typed while the version of another tab is loading goes on top of it', async ({
  page,
  context,
}) => {
  await signUp(page, '読み込み中の入力テスト社');
  const { url, siteId } = await createSite(page, '読み込み中の入力の確認サイト');
  const tabB = await context.newPage();
  await tabB.goto(url);
  await editHero(tabB, '見出し', 'タブBの見出し');
  await revision(tabB, 2);

  await editHero(page, '見出し', 'タブAの見出し');
  const a = new Studio(page);
  await expect(a.conflict).toBeVisible();
  let answer = () => {};
  const held = new Promise<void>((ok) => (answer = ok));
  await page.route(`**/api/v1/orgs/*/sites/${siteId}`, async (route) => {
    await held;
    await route.continue();
  });
  await a.conflict.getByRole('button', { name: '自分の変更を捨てる' }).click();
  await editHero(page, 'サブ見出し', 'そのあとの説明');
  answer();

  await expect(a.conflict).toHaveCount(0);
  await revision(page, 3);
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('タブBの見出し');
  await expect(preview(page)).toContainText('そのあとの説明');
});

test('an undo that meets the same place in another tab says so before it writes over it', async ({
  page,
  context,
}) => {
  await signUp(page, '取り消しと競合テスト社');
  const { url } = await createSite(page, '取り消しの競合確認サイト');
  const heading = (tab: Page) => preview(tab).getByRole('heading', { level: 1 });
  const before = (await heading(page).textContent())!;
  await editHero(page, '見出し', 'タブAの見出し');
  await revision(page, 2);
  const tabB = await context.newPage();
  await tabB.goto(url);
  await editHero(tabB, '見出し', 'タブBの見出し');
  await revision(tabB, 3);

  // Tab A has not seen that, and takes its own heading back
  const a = new Studio(page);
  await a.undo();
  await expect(a.conflict).toContainText('同じ箇所（1件）が、ほかの画面で先に変更されていました');
  await expect(a.conflict.getByRole('button', { name: '両方を残す' })).toHaveCount(0);
  await tabB.reload();
  await expect(heading(tabB)).toHaveText('タブBの見出し');

  await a.conflict.getByRole('button', { name: '自分の変更で上書き' }).click();
  await expect(status(page)).toContainText('最新の内容に重ねて保存しました');
  await revision(page, 4);
  await expect(heading(page)).toHaveText(before);
});

/** 別の利用者（別ブラウザ）として操作する。試験の利用者IP（回数制限の単位）は端末設定から引き継ぐ。 */
async function newUserContext(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({
    baseURL,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    extraHTTPHeaders: test.info().project.use.extraHTTPHeaders,
  });
  return { context, page: await context.newPage() };
}

test('組織間の分離：他組織のサイト・版・APIに届かない', async ({ browser, baseURL }) => {
  const a = await newUserContext(browser, baseURL);
  const b = await newUserContext(browser, baseURL);
  try {
    const slugA = await signUp(a.page, '組織A（試験）');
    const siteA = await createSite(a.page, '組織Aの秘密サイト');
    const orgsA = await (await a.page.request.get('/api/v1/orgs')).json();
    const orgIdA: string = orgsA.orgs[0].id;
    const revsA = await (
      await a.page.request.get(`/api/v1/orgs/${orgIdA}/sites/${siteA.siteId}/revisions`)
    ).json();
    const revIdA: string = revsA.revisions[0].id;

    const slugB = await signUp(b.page, '組織B（試験）');
    await createSite(b.page, '組織Bのサイト');
    const orgsB = await (await b.page.request.get('/api/v1/orgs')).json();
    const orgIdB: string = orgsB.orgs[0].id;
    expect(orgIdB).not.toBe(orgIdA);

    // 画面：Aの組織URL・Aのサイトを自組織URLで開いても 404
    expect((await b.page.goto(siteA.url))!.status()).toBe(404);
    expect((await b.page.goto(`/app/${slugB}/sites/${siteA.siteId}`))!.status()).toBe(404);
    await b.page.goto(`/app/${slugB}`);
    await expect(b.page.getByText('組織Aの秘密サイト')).toHaveCount(0);
    await expect(b.page.getByRole('link', { name: '組織Bのサイト' })).toBeVisible();

    // API：Aの組織IDでも、自組織IDにAのサイトIDを組み合わせても 404（存在を明かさない）
    const reqB = b.page.request;
    for (const path of [
      `/api/v1/orgs/${orgIdA}/sites`,
      `/api/v1/orgs/${orgIdA}/sites/${siteA.siteId}`,
      `/api/v1/orgs/${orgIdB}/sites/${siteA.siteId}`,
      `/api/v1/orgs/${orgIdB}/sites/${siteA.siteId}/revisions/${revIdA}`,
      `/api/v1/orgs/${orgIdA}/members`,
      `/api/v1/orgs/${orgIdA}/assets`,
    ]) {
      expect((await reqB.get(path)).status(), path).toBe(404);
    }
    const edit = await reqB.post(`/api/v1/orgs/${orgIdB}/sites/${siteA.siteId}/edits`, {
      data: { baseRevisionId: revIdA, ops: [{ op: 'update_meta', changes: { name: '乗っ取り' } }] },
    });
    expect(edit.status()).toBe(404);

    // Aの側では何も変わっていない
    await a.page.goto(`/app/${slugA}`);
    await expect(a.page.getByRole('link', { name: '組織Aの秘密サイト' })).toBeVisible();
    await a.page.goto(siteA.url);
    await revision(a.page, 1);
  } finally {
    await a.context.close();
    await b.context.close();
  }
});

test('未ログインで管理画面を開くとログインへ移動し、ログイン後に戻る', async ({
  page,
  browser,
  baseURL,
}) => {
  const email = uniqueEmail('login');
  const res = await page.request.post('/api/v1/auth/signup', {
    data: { displayName: '試験 花子', orgName: 'ログイン確認社', email, password: PASSWORD },
  });
  expect(res.status()).toBe(200);
  const { org } = await res.json();

  const fresh = await newUserContext(browser, baseURL);
  try {
    await fresh.page.goto(`/app/${org.slug}`);
    await expect(fresh.page).toHaveURL(/\/login\?next=/);
    await fresh.page.getByLabel('メールアドレス').fill(email);
    await fresh.page.getByLabel('パスワード').fill('wrong-password-000');
    await fresh.page.getByRole('button', { name: 'ログイン' }).click();
    await expect(fresh.page.getByRole('alert')).toBeVisible();
    await fresh.page.getByLabel('パスワード').fill(PASSWORD);
    await fresh.page.getByRole('button', { name: 'ログイン' }).click();
    await fresh.page.waitForURL(new RegExp(`/app/${org.slug}$`));
    // An organization without a site starts with the request, and the templates in its own name
    await expect(
      fresh.page.getByRole('heading', { name: 'どんなサイトを作りますか', level: 1 }),
    ).toBeVisible();
    await expect(fresh.page.locator('.vx-sitethumb').first()).toContainText('ログイン確認社');
    await expect(fresh.page.getByLabel('組織を切り替える')).toHaveText('ログイン確認社');
  } finally {
    await fresh.context.close();
  }
});
