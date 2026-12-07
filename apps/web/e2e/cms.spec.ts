import { expect, test, type Browser, type Page } from '@playwright/test';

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
  await page.getByRole('button', { name: '登録してはじめる' }).click();
  await page.waitForURL(/\/app\/[^/]+$/);
  return new URL(page.url()).pathname.split('/')[2]!;
}

async function createSite(page: Page, name: string): Promise<{ url: string; siteId: string }> {
  await page.getByLabel('サイト名').fill(name);
  await page.getByRole('button', { name: 'サイトを作成' }).click();
  await page.waitForURL(/\/sites\/[^/]+$/);
  await expect(page.getByLabel('セクション一覧')).toBeVisible();
  const url = page.url();
  return { url, siteId: new URL(url).pathname.split('/').at(-1)! };
}

const preview = (page: Page) => page.getByTestId('preview');
const status = (page: Page) => page.locator('.studio [role="status"].adm-alert--ok');
const revisionBadge = (page: Page) => page.locator('.studio__bar .adm-badge').first();

async function editHero(page: Page, field: string, value: string) {
  const list = page.getByLabel('セクション一覧');
  const hero = list.locator('li').first();
  const editor = hero.locator('form');
  if (!(await editor.isVisible())) await hero.getByRole('button').first().click();
  await editor.getByLabel(field, { exact: true }).fill(value);
  await editor.getByRole('button', { name: '保存', exact: true }).click();
}

test('制作スタジオ：保存・再読込・スマホのみ並び替え・ページ追加・取り消し・履歴', async ({
  page,
}) => {
  await signUp(page, 'ヒカリ照明（試験）');
  await createSite(page, 'ヒカリ照明 製品サイト');
  await expect(revisionBadge(page)).toHaveText('版 1');

  // 見出しの部分編集 → 保存 → 再読込しても残る
  await editHero(page, '見出し', 'ひかりを、かたちに。');
  await expect(status(page)).toContainText('保存しました');
  await expect(status(page)).toContainText('見出し');
  await expect(revisionBadge(page)).toHaveText('版 2');
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('ひかりを、かたちに。');
  await page.reload();
  await expect(revisionBadge(page)).toHaveText('版 2');
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('ひかりを、かたちに。');

  // 本文セクションを追加し、見出しを付ける
  const addSection = page.getByRole('form', { name: 'セクションを追加' });
  await addSection.getByLabel('セクションを追加').selectOption('text');
  await addSection.getByRole('button', { name: '追加' }).click();
  await expect(revisionBadge(page)).toHaveText('版 3');
  const textItem = page.getByLabel('セクション一覧').locator('li').nth(1);
  await textItem.locator('form').getByLabel('見出し', { exact: true }).fill('施工事例のご紹介');
  await textItem.locator('form').getByRole('button', { name: '保存', exact: true }).click();
  await expect(revisionBadge(page)).toHaveText('版 4');

  // スマホのみ、本文セクションを先頭へ（PCの順序は変えない）
  await textItem.getByRole('button', { name: 'スマホのみ先頭へ' }).click();
  await expect(revisionBadge(page)).toHaveText('版 5');
  await expect(textItem.getByText('スマホで先頭')).toBeVisible();
  const heroBox = () => preview(page).locator('section').first().boundingBox();
  const textBox = () =>
    preview(page).locator('section', { hasText: '施工事例のご紹介' }).boundingBox();
  await page.getByRole('button', { name: 'PC', exact: true }).click();
  expect((await heroBox())!.y).toBeLessThan((await textBox())!.y);
  await page.getByRole('button', { name: 'スマホ', exact: true }).click();
  await expect(preview(page)).toHaveAttribute('data-device', 'mobile');
  expect((await textBox())!.y).toBeLessThan((await heroBox())!.y);

  // 事例ページを追加 → ナビゲーションにも出る
  const addPage = page.getByRole('form', { name: 'ページを追加' });
  await addPage.getByLabel('タイトル').fill('施工事例');
  await addPage.getByLabel('URL').fill('cases');
  await addPage.getByLabel('種類').selectOption('case');
  await addPage.getByRole('button', { name: '追加' }).click();
  await expect(revisionBadge(page)).toHaveText('版 6');
  const pages = page.getByLabel('ページ一覧');
  await expect(pages.getByRole('button', { name: '施工事例 /cases' })).toBeVisible();
  await expect(preview(page).getByRole('navigation', { name: 'サイト内' })).toContainText(
    '施工事例',
  );

  // 直前の変更（ページ追加）だけを取り消す。ほかの変更は残る
  await page.getByRole('button', { name: '直前の変更を取り消す' }).click();
  await expect(status(page)).toContainText('版 6 の変更を取り消しました');
  await expect(revisionBadge(page)).toHaveText('版 7');
  await expect(pages.getByRole('button', { name: '施工事例 /cases' })).toHaveCount(0);
  await expect(textItem.getByText('スマホで先頭')).toBeVisible();

  // 再読込（サーバーから取り直し）後も整合
  await page.reload();
  await expect(revisionBadge(page)).toHaveText('版 7');
  await expect(
    page.getByLabel('ページ一覧').getByRole('button', { name: '施工事例 /cases' }),
  ).toHaveCount(0);
  await expect(page.getByLabel('セクション一覧').locator('li').nth(1)).toContainText(
    'スマホで先頭',
  );
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('ひかりを、かたちに。');

  // 履歴：差分の表示と、版2への復元
  await page.getByRole('tab', { name: '履歴' }).click();
  const history = page.getByLabel('版の履歴');
  await expect(history.locator('li')).toHaveCount(7);
  const v6 = history.locator('li').filter({ has: page.getByText('版 6', { exact: true }) });
  await expect(v6).toContainText('取り消し済み');
  const v2 = history.locator('li').filter({ has: page.getByText('版 2', { exact: true }) });
  await v2.getByRole('button', { name: '差分' }).click();
  await expect(v2).toContainText('見出し');
  page.once('dialog', (d) => d.accept());
  await v2.getByRole('button', { name: 'この版に戻す' }).click();
  await expect(status(page)).toContainText('版 2 を復元しました');
  await expect(revisionBadge(page)).toHaveText('版 8');
  await expect(page.getByLabel('セクション一覧').locator('li')).toHaveCount(1);
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('ひかりを、かたちに。');
});

test('2タブから同じ版を編集すると競合を示し、再適用または最新の読み込みを選べる', async ({
  page,
  context,
}) => {
  await signUp(page, '二重編集テスト社');
  const { url } = await createSite(page, '競合確認サイト');
  const tabB = await context.newPage();
  await tabB.goto(url);
  await expect(revisionBadge(tabB)).toHaveText('版 1');

  await editHero(page, '見出し', 'タブAの見出し');
  await expect(revisionBadge(page)).toHaveText('版 2');

  // タブBは古い版（版1）を基準に別の項目を保存 → 競合
  await editHero(tabB, 'サブ見出し', 'タブBの説明');
  const conflictB = tabB.locator('.studio [role="alert"]');
  await expect(conflictB).toContainText('他の変更');
  await expect(revisionBadge(tabB)).toHaveText('版 1');
  await conflictB.getByRole('button', { name: '自分の変更を最新に再適用' }).click();
  await expect(status(tabB)).toContainText('最新版に再適用して保存しました');
  await expect(revisionBadge(tabB)).toHaveText('版 3');
  await expect(preview(tabB).getByRole('heading', { level: 1 })).toHaveText('タブAの見出し');
  await expect(preview(tabB)).toContainText('タブBの説明');

  // タブAは版2のまま → 競合 → 最新を読み込むと両方の変更が見える
  await editHero(page, '見出し', 'タブAの見出し（改）');
  const conflictA = page.locator('.studio [role="alert"]');
  await expect(conflictA).toBeVisible();
  await conflictA.getByRole('button', { name: /最新を読み込む/ }).click();
  await expect(conflictA).toHaveCount(0);
  await expect(revisionBadge(page)).toHaveText('版 3');
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('タブAの見出し');
  await expect(preview(page)).toContainText('タブBの説明');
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
    await expect(a.page.getByText('組織Aの秘密サイト')).toBeVisible();
    await a.page.goto(siteA.url);
    await expect(revisionBadge(a.page)).toHaveText('版 1');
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
    await expect(
      fresh.page.getByRole('heading', { name: 'ログイン確認社 のサイト' }),
    ).toBeVisible();
  } finally {
    await fresh.context.close();
  }
});
