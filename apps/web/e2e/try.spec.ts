import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { textsOf } from '../src/marketing/texts';
import { expectAccessible } from './axe';
import {
  adminCli,
  apiSignUp,
  ask3d,
  byScreenshot,
  expectNoHorizontalOverflow,
  expectUsable,
  loseAnswers,
  lostConnection,
  ownAddress,
  PASSWORD,
  snap,
  uniqueEmail,
} from './helpers';
import { Studio, write } from './studio';

// The studio without an account (/try): everything stays in the browser, and goes along into an account.

test.use(ownAddress(18, 28));

/** A headline names its section in many places of the studio. */
const LONG =
  'ケーブルのいらない明かりを、棚の上にも、庭のテーブルにも、どこへでも持って歩ける暮らし';
const PINK = 'screen.png';
/** A picture in a color that nothing in the templates has. */
const pink = () =>
  sharp({ create: { width: 390, height: 844, channels: 3, background: '#ff00ff' } })
    .png()
    .toBuffer();
/** Share of it in what is drawn: light and glass change the color a little. */
async function pinkIn(target: Locator): Promise<number> {
  const { data, info } = await sharp(await target.screenshot())
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let found = 0;
  for (let i = 0; i < data.length; i += 3)
    if (data[i]! > 120 && data[i + 2]! > 120 && data[i + 1]! < 0.5 * data[i]!) found++;
  return found / (info.width * info.height);
}

const headline = (page: Page) =>
  new Studio(page).preview.getByRole('heading', { level: 1 }).first();
const kept = (page: Page) => page.getByRole('region', { name: 'アカウントなしで作ったサイト' });
/** The page in the card is a picture for a screen reader, and so it is none of the roles. */
const keptHeadline = (page: Page) => kept(page).locator('.site-hero h1');
const account = (page: Page) => page.getByRole('dialog', { name: '公開にはアカウントが必要です' });

/** Fills in the sign-up, which leads on to creating a site. Returns the address of the new organization. */
async function signUp(page: Page, org: string) {
  await page.waitForURL(/\/signup$/);
  await page.getByLabel('お名前').fill('試験 太郎');
  await page.getByLabel('会社・団体名').fill(org);
  await page.getByLabel('メールアドレス').fill(uniqueEmail('try'));
  await page.getByLabel('パスワード（10文字以上）').fill(PASSWORD);
  await page.getByRole('button', { name: 'アカウントを作成' }).click();
  await page.waitForURL(/\/app\/[^/]+\/new$/);
  return new URL(page.url()).pathname.split('/')[2]!;
}

/** Errors in the page from now on, among them everything that its own policy blocks. */
function errorsOf(page: Page) {
  const all: string[] = [];
  page.on('console', (m) => {
    // A software renderer complains about its own speed
    if (m.type() !== 'error' || /GL Driver Message|GPU stall/.test(m.text())) return;
    if (!byScreenshot(page, m.text())) all.push(m.text());
  });
  page.on('pageerror', (e) => void all.push(e.message));
  return all;
}

/** Everything that the page asks for, from now on. */
function requestsOf(page: Page) {
  const all: { method: string; url: string }[] = [];
  page.on('request', (r) => {
    // What the policy refuses is on the console as well, where only the style of a screenshot is let through
    if (r.url().endsWith('/api/csp-report') && byScreenshot(page, 'style-src-elem blocked inline'))
      return;
    all.push({ method: r.method(), url: r.url() });
  });
  return {
    /** What left the browser although nothing may: the page itself and its files are only read. */
    sent: () =>
      all
        .filter(({ method, url }) => method !== 'GET' || new URL(url).pathname.startsWith('/api/'))
        .map(({ method, url }) => `${method} ${url}`),
    elsewhere: (home: string) =>
      all.map((r) => r.url).filter((url) => /^https?:/.test(url) && !url.startsWith(home)),
  };
}

test.beforeEach(async ({ page }) => {
  // Without a graphics chip nothing is drawn, unless the page asks for a quality
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.dataset.voxigonQuality = 'low';
    });
  });
});

test('without an account: edit a site with an own picture, go on after a reload, sign up, and have it', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const studio = new Studio(page);
  const asked = requestsOf(page);
  const errors = errorsOf(page);
  await page.goto('/try?template=app');
  await studio.ready();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(headline(page)).toContainText('予約も連絡も');
  await expect(studio.saveState).toHaveText('このブラウザに保存されます');
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
  await snap(page, 'try', { mobile: true });

  // Nobody has come past the terms at a sign-up here. They open beside the work
  const menu = page.getByRole('button', { name: 'サイトのメニュー' });
  const documents = ['利用規約', 'プライバシーポリシー'];
  for (const name of documents) {
    await menu.click();
    const link = page.getByRole('menuitem', { name, exact: true });
    await expectUsable(page, link);
    const [opened] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await expect(opened.getByRole('heading', { level: 1 })).toHaveText(name);
    await opened.close();
  }

  // A text, taken back and brought again
  await studio.editSection(0, '見出し', '明かりをアプリで');
  await studio.revision(2);
  await expect(headline(page)).toHaveText('明かりをアプリで');
  await studio.closeSheets();
  await studio.undo();
  await studio.revision(3);
  await expect(headline(page)).toContainText('予約も連絡も');
  await page.getByRole('button', { name: 'やり直す', exact: true }).click();
  await studio.revision(4);
  await expect(headline(page)).toHaveText('明かりをアプリで');

  // A picture on the phone in the 3D. A wrong file is refused with the words of the product
  await studio.open('構成');
  await studio.left.getByRole('button', { name: '3D演出', exact: true }).click();
  await studio.left.getByRole('button', { name: '手前のスマホ', exact: true }).click();
  const field = studio.right.getByRole('button', { name: /^面に入れる画像:/ });
  await studio.open('設定');
  await expect(field).toHaveAccessibleName('面に入れる画像: 画像を選ぶ');
  await field.click();
  const pick = async (file: { name: string; mimeType: string; buffer: Buffer }) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page
        .getByRole('dialog', { name: '面に入れる画像' })
        .getByRole('button', { name: 'ファイルを追加' })
        .click(),
    ]);
    await chooser.setFiles(file);
  };
  await pick({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('only text') });
  await expect(studio.error).toContainText('「notes.png」を追加できませんでした。');
  await pick({ name: PINK, mimeType: 'image/png', buffer: await pink() });
  await expect(field).toHaveAccessibleName(`面に入れる画像: ${PINK}`);
  await studio.revision(5);
  await studio.saved();
  await studio.closeSheets();
  await expect.poll(() => pinkIn(studio.preview), { timeout: 30_000 }).toBeGreaterThan(0.02);

  // Loading the page again goes on here, with the text, the picture and the history
  await page.reload();
  await studio.ready();
  await expect(headline(page)).toHaveText('明かりをアプリで');
  await studio.revision(5);
  await expect(studio.saveState).toHaveText('このブラウザに保存済み');
  await expect.poll(() => pinkIn(studio.preview), { timeout: 30_000 }).toBeGreaterThan(0.02);
  await snap(page, 'try-edited', { mobile: true });

  // Publishing needs an account. Closing the dialog leads back to the work
  const publish = page.getByRole('button', { name: '公開', exact: true });
  await publish.click();
  await expect(account(page)).toContainText('今のサイトは、画像も含めて引き継がれます。');
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
  await snap(page, 'try-account', { mobile: true });
  await page.keyboard.press('Escape');
  await expect(account(page)).toHaveCount(0);
  await expect(publish).toBeFocused();
  expect(asked.sent()).toEqual([]);
  expect(asked.elsewhere(baseURL!)).toEqual([]);
  expect(errors).toEqual([]);

  await publish.click();
  const toSignUp = account(page).getByRole('link', { name: '新規登録' });
  await expectUsable(page, toSignUp);
  await toSignUp.click();
  const org = await signUp(page, 'ヒカリ照明');

  // It is there before the templates, as it will be: under the name of the organization
  const card = kept(page);
  await expect(keptHeadline(page)).toHaveText('明かりをアプリで');
  await expect(card.getByLabel('サイト名')).toHaveValue('ヒカリ照明');
  await expect(card.locator('.site-header')).toContainText('ヒカリ照明');
  await expect.poll(() => pinkIn(card), { timeout: 30_000 }).toBeGreaterThan(0.01);
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
  await snap(page, 'try-kept', { mobile: true });
  await card.getByLabel('サイト名').fill('ヒカリのアプリ');
  const create = card.getByRole('button', { name: 'このサイトを作成' });
  await expectUsable(page, create);
  await create.click();

  // The same site, now in the account, with its picture among the files of the organization
  await page.waitForURL(/\/sites\/[^/]+$/);
  await studio.ready();
  await studio.revision(1);
  await expect(headline(page)).toHaveText('明かりをアプリで');
  await expect(studio.preview.locator('.site-header')).toContainText('ヒカリのアプリ');
  await expect.poll(() => pinkIn(studio.preview), { timeout: 30_000 }).toBeGreaterThan(0.02);
  await snap(page, 'try-created', { mobile: true });
  await menu.click();
  await expect(page.getByRole('menuitem', { name: 'キーボードショートカット' })).toBeVisible();
  for (const name of documents) await expect(page.getByRole('menuitem', { name })).toHaveCount(0);
  await page.goto(`/app/${org}/assets`);
  await expect(page.getByText(PINK)).toBeVisible();

  // The copy in the browser is gone
  await page.goto(`/app/${org}/new`);
  await expect(page.getByRole('list', { name: '見本' })).toBeVisible();
  await expect(kept(page)).toHaveCount(0);
  await page.goto('/try?template=app');
  await studio.ready();
  await expect(headline(page)).toContainText('予約も連絡も');
});

test('several templates: each one goes on by itself, and beginning again can be taken back', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const studio = new Studio(page);
  const asked = requestsOf(page);
  /** A phone has the list in the menu of the site. */
  const starts = async (name: string) => {
    if (studio.narrow) {
      await page.getByRole('button', { name: 'サイトのメニュー' }).click();
      await page.getByRole('menuitem', { name: 'テンプレート' }).click();
    } else await page.getByRole('button', { name: 'テンプレート' }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  await page.goto('/try');
  await studio.ready();
  await expect(page).toHaveURL(/\/try\?template=launch$/);
  await expect(headline(page)).toContainText('部屋の真ん中に');
  await studio.editSection(0, '見出し', LONG);
  await studio.revision(2);
  await studio.saved();
  // The long name pushes nothing out of reach
  const ask = { name: 'AIに依頼' };
  await expectUsable(page, page.getByTestId('part-ai').getByRole('button', ask));
  await studio.closeSheets();
  await expectUsable(page, (await studio.open('AI')).getByRole('button', ask));
  await studio.closeSheets();

  await starts('アプリ');
  await page.waitForURL(/template=app$/);
  await studio.ready();
  await expect(headline(page)).toContainText('予約も連絡も');
  await expect(studio.saveState).toHaveText('このブラウザに保存されます');

  // Coming back says that it goes on, and offers to begin again
  await starts('製品の発表');
  await page.waitForURL(/template=launch$/);
  await studio.ready();
  await expect(headline(page)).toHaveText(LONG);
  const notice = page.getByTestId('studio-notice');
  await expect(notice).toContainText('前回の続きを開きました');
  await notice.getByRole('button', { name: '最初からやり直す' }).click();
  await expect(headline(page)).toContainText('部屋の真ん中に');
  await expect(notice).toContainText('最初の状態に戻しました');
  await notice.getByRole('button', { name: '取り消す' }).click();
  await expect(headline(page)).toHaveText(LONG);
  await studio.revision(2);
  expect(asked.sent()).toEqual([]);
});

test('deleting a page that buttons lead to: the studio says what became of them, and puts them back', async ({
  page,
}) => {
  await page.goto('/try?template=corporate');
  const studio = new Studio(page);
  await studio.ready();
  // One is in the first section, which can do without it, and one in the call to action, which cannot
  const buttons = studio.preview.locator('.site-btn', { hasText: '問い合わせる' });
  await expect(buttons).toHaveCount(2);
  const contact = studio.pageButton('お問い合わせ', 'contact');
  await studio.open('構成');
  await studio.pages.getByRole('button', { name: 'お問い合わせの操作' }).click();
  await page.getByRole('menuitem', { name: '削除', exact: true }).click();
  const notice = page.getByTestId('studio-notice');
  await expect(notice).toContainText('お問い合わせを削除しました');
  await expect(notice.getByRole('listitem')).toHaveText([
    'ここへつながるボタン1個も外しました',
    'ボタン1個のリンク先を「ホーム」に変えました',
  ]);
  await expect(contact).toHaveCount(0);
  await expect(buttons).toHaveCount(1);
  await notice.getByRole('button', { name: '元に戻す' }).click();
  await expect(contact).toHaveCount(1);
  await expect(buttons).toHaveCount(2);
  await studio.saved();
});

test('a new call to action leads to the page for enquiries, not to a sample address', async ({
  page,
}) => {
  await page.goto('/try?template=corporate');
  const studio = new Studio(page);
  await studio.ready();
  await studio.addSection('行動の呼びかけ', '縦に積む');
  const button = (await studio.open('設定')).getByRole('group', { name: 'メインのボタン' });
  await expect(button.getByLabel('リンク先', { exact: true })).toHaveValue('page');
  await expect(button.getByLabel('ページ', { exact: true }).locator('option:checked')).toHaveText(
    'お問い合わせ',
  );
});

test('while something is being composed, its keys belong to the input method', async ({ page }) => {
  await page.goto('/try?template=corporate');
  const studio = new Studio(page);
  // What a browser sends for the Enter that only confirms Japanese input
  const press = (field: Locator, key: string) =>
    field.dispatchEvent('keydown', { key, isComposing: true, keyCode: 229 });

  const space = (await studio.sectionForm(1)).getByRole('spinbutton', { name: '上の余白' });
  await space.fill('１２');
  for (const key of ['Enter', 'ArrowUp', 'Escape']) await press(space, key);
  await expect(space).toHaveValue('１２');
  await space.press('Enter');
  await expect(space).toHaveValue('12');

  const layers = await studio.open('構成');
  await layers.getByRole('button', { name: 'ページを追加', exact: true }).click();
  const title = page.getByRole('form', { name: 'ページを追加' }).getByLabel('タイトル');
  await title.fill('さいよう');
  await press(title, 'Escape');
  await expect(title).toHaveValue('さいよう');
  await title.press('Escape');
  await expect(title).toHaveCount(0);
});

test('the keyboard gets into every menu of the studio, and back out to where it was', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Phones have no keyboard');
  await page.goto('/try?template=event');
  const studio = new Studio(page);
  // The first entry of a list cannot go up: its menu begins with something that takes no focus
  await studio.sectionForm(1);
  const openers = await page.locator('.vx-studio [aria-haspopup]:visible').all();
  expect(openers.length).toBeGreaterThan(12);
  const menu = page.locator('.vx-pop');
  for (const opener of openers) {
    const name = await opener.getAttribute('aria-label');
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(menu, `${name} opens`).toHaveCount(1);
    await expect
      .poll(() => menu.evaluate((m) => m.contains(document.activeElement)), `inside ${name}`)
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(menu, `${name} closes`).toHaveCount(0);
    await expect(opener, `back at ${name}`).toBeFocused();
  }
  await expect(studio.section(1)).toHaveAttribute('data-selected', 'true');
});

test('the front page: what is made in its studio goes along, too', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Phones see a picture of the studio');
  test.setTimeout(120_000);
  const studio = new Studio(page);
  const errors = errorsOf(page);
  await ask3d(page);
  await page.goto('/ja');
  const stage = page.locator('.home-stage');
  await expect(stage).toHaveAttribute('data-live', '', { timeout: 30_000 });
  await page
    .getByRole('link', { name: textsOf('ja').stage.openEditor })
    .first()
    .click();
  await expect(stage).toHaveAttribute('data-at', 'open', { timeout: 15_000 });
  await studio.editSection(0, '見出し', '回る看板');
  await studio.saved();

  // The dialog leaves the page around where it is. Otherwise that would put the studio away again
  const place = await page.evaluate(() => window.scrollY);
  const publish = page.getByRole('button', { name: '公開', exact: true });
  await publish.click();
  await expect(account(page).getByRole('link', { name: '新規登録' })).toBeFocused();
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.scrollY)).toBe(place);
  await page.keyboard.press('Escape');
  await expect(account(page)).toHaveCount(0);
  await expect(publish).toBeFocused();
  expect(errors).toEqual([]);

  await publish.click();
  await account(page).getByRole('link', { name: '新規登録' }).click();
  const org = await signUp(page, 'ヒカリ照明');
  await expect(keptHeadline(page)).toHaveText('回る看板');
  // An organization without sites shows it on its first page as well
  await page.goto(`/app/${org}`);
  await expect(keptHeadline(page)).toHaveText('回る看板');
  await kept(page).getByRole('button', { name: 'このサイトを作成' }).click();
  await page.waitForURL(/\/sites\/[^/]+$/);
  await studio.ready();
  await expect(headline(page)).toHaveText('回る看板');
});

test('with an account: a lost answer makes no second site, and the work is not on offer any more', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const studio = new Studio(page);
  const { org } = await apiSignUp(request, 'ヒカリ照明', { plan: 'free' });
  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto('/try?template=event');
  await studio.ready();
  await studio.editSection(0, '見出し', '明かりの会');
  await studio.revision(2);
  await studio.saved();
  await studio.closeSheets();
  await page.getByRole('button', { name: '公開', exact: true }).click();
  await account(page).getByRole('link', { name: 'アカウントで続ける' }).click();
  await page.waitForURL(`**/app/${org.slug}/new`);

  const lose = await loseAnswers(page, '**/api/v1/orgs/*/sites');
  const create = kept(page).getByRole('button', { name: 'このサイトを作成' });
  lose(1);
  await create.click();
  await expect(lostConnection(page)).toBeVisible();
  // The site of that request takes the only place of the free plan. Asking again leads to it, not to a higher plan
  await page.reload();
  await create.click();
  await page.waitForURL(/\/sites\/[^/]+$/);
  await studio.ready();
  await expect(headline(page)).toHaveText('明かりの会');
  await page.goto(`/app/${org.slug}`);
  await expect(page.getByTestId('site-status')).toHaveCount(1);
  await page.goto(`/app/${org.slug}/new`);
  await expect(page.getByRole('list', { name: '見本' })).toBeVisible();
  await expect(kept(page)).toHaveCount(0);
});

test('with an account: the site waits until the plan has room, in the languages of the plan', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const studio = new Studio(page);
  const { org } = await apiSignUp(request, 'ヒカリ照明', { plan: 'free' });
  const first = await request.post(`/api/v1/orgs/${org.id}/sites`, { data: { name: '最初' } });
  expect(first.status()).toBe(200);
  await page.context().addCookies((await request.storageState()).cookies);

  await page.goto('/try?template=event');
  await studio.ready();
  await studio.editSection(0, '見出し', '明かりの会');
  await studio.revision(2);
  // A second language, with one text in it
  await studio.open('言語');
  await page.getByRole('button', { name: '言語を追加' }).click();
  await page.getByRole('menuitem', { name: 'English' }).click();
  await studio.revision(3);
  await expectAccessible(page);
  await studio.editSection(0, '見出し', 'An evening of light');
  await studio.revision(4);
  await studio.saved();
  await studio.closeSheets();

  // Somebody who is logged in does not have to sign up or to log in
  await page.getByRole('button', { name: '公開', exact: true }).click();
  await expect(account(page).getByRole('link')).toHaveCount(1);
  await account(page).getByRole('link', { name: 'アカウントで続ける' }).click();
  await page.waitForURL(`**/app/${org.slug}/new`);
  const card = kept(page);
  await expect(keptHeadline(page)).toHaveText('明かりの会');
  await expect(card).toContainText('英語は外して作成します');
  await expectNoHorizontalOverflow(page);

  // The free plan has one site. Nothing is uploaded or lost
  const asked = requestsOf(page);
  await write(card.getByLabel('サイト名'), '明かりの会');
  await card.getByRole('button', { name: 'このサイトを作成' }).click();
  const offer = page.getByRole('dialog');
  await expect(offer).toHaveAccessibleName('サイトの数が上限に達しています');
  await snap(page, 'try-plan', { mobile: true });
  await page.keyboard.press('Escape');
  await expect(offer).toHaveCount(0);
  expect(asked.sent().filter((r) => r.startsWith('POST'))).toEqual([]);

  adminCli(['plan', 'grant', org.slug, 'team', 'E2E']);
  await page.reload();
  await expect(card).toBeVisible();
  await expect(card).not.toContainText('英語は外して作成します');
  await card.getByLabel('サイト名').fill('明かりの会');
  await card.getByRole('button', { name: 'このサイトを作成' }).click();
  await page.waitForURL(/\/sites\/[^/]+$/);
  await studio.ready();
  await expect(headline(page)).toHaveText('明かりの会');
  await studio.open('言語');
  await page.locator('li[data-lang="en"] button.vx-row').click();
  await expect(headline(page)).toHaveText('An evening of light');
});
