import type { SiteDocument } from '@mirai/site-schema';
import { expect, test, type Page } from '@playwright/test';
import { apiSignUp, ownAddress, SiteApi } from './helpers';
import { Studio } from './studio';

// Leaving the studio never loses a change (LA-C-201): a link and the browser's Back wait until
// everything is saved, and ask if that is not possible. Coming back leads to where the work was.

test.use(ownAddress(46, 47));
test.describe.configure({ timeout: 90_000 });

let org: { id: string; slug: string };
let cookies: Awaited<ReturnType<ReturnType<Page['context']>['cookies']>>;
test.beforeAll(async ({ playwright }, info) => {
  const request = await playwright.request.newContext({
    baseURL: info.project.use.baseURL!,
    extraHTTPHeaders: info.project.use.extraHTTPHeaders,
  });
  ({ org } = await apiSignUp(request, `離れるとき（${info.project.name}）`));
  cookies = (await request.storageState()).cookies as typeof cookies;
  await request.dispose();
});

/** Opens a new site in the studio, the way somebody gets there: from the list of sites. */
async function work(page: Page, name: string) {
  await page.context().addCookies(cookies);
  const site = await SiteApi.create(page.request, org.id, name);
  await page.goto(`/app/${org.slug}`);
  await page.getByRole('link', { name, exact: true }).first().click();
  await page.waitForURL(`**/sites/${site.siteId}`);
  const studio = new Studio(page);
  await studio.ready();
  const heading = async () => {
    const { document } = await site.draft();
    return (document.pages[0]!.sections[0] as unknown as { props: { heading: string } }).props
      .heading;
  };
  return {
    site,
    studio,
    /** The heading as the server has it. */
    heading,
    shown: studio.preview.locator('h1').first(),
    /** Types on the canvas and leaves the field open, as somebody in a hurry does. */
    async type(text: string) {
      await studio.closeSheets();
      await studio.preview.locator('h1').first().dblclick();
      const field = page.getByTestId('inline-editor');
      await expect(field).toBeFocused();
      await field.fill(text);
    },
    publish: () => page.locator('.vx-bar').getByRole('link', { name: '公開', exact: true }).click(),
  };
}
/** Requests that save fail as they do without a connection, while pages still load. */
const cut = (page: Page) => page.route('**/edits', (r) => r.abort('connectionfailed'));
/** Presses Back where that is held up: Playwright would wait for a page that does not come. */
const back = (page: Page) => void page.goBack().catch(() => {});
const question = (page: Page) =>
  page.getByRole('dialog', { name: '1件の変更をまだ保存できていません' });

test('the publishing page opens with what was typed a moment before', async ({ page }) => {
  const { site, type, publish, heading } = await work(page, '急いで公開');
  // A slow answer, but not slow enough to be told about
  await page.route('**/edits', async (r) => {
    await new Promise((ok) => setTimeout(ok, 500));
    await r.continue();
  });
  await type('入力した直後の見出し');
  await publish();
  await page.waitForURL(`**/sites/${site.siteId}/publish`);
  expect(await heading()).toBe('入力した直後の見出し');
  await expect(question(page)).toHaveCount(0);
});

test('coming back shows the changes of the visit, and undo still knows them', async ({ page }) => {
  const { studio, site, type, publish, shown, heading } = await work(page, '戻ると続きから');
  const before = await heading();
  await type('一度目の見出し');
  await publish();
  await page.waitForURL('**/publish');
  await page.goBack();
  await page.waitForURL(`**/sites/${site.siteId}`);
  await studio.ready();
  await expect(shown).toHaveText('一度目の見出し');

  // The next change goes on top of it, without a conflict
  await type('二度目の見出し');
  await publish();
  await page.waitForURL('**/publish');
  expect(await heading()).toBe('二度目の見出し');
  await page.goBack();
  await studio.ready();
  await studio.undo();
  await expect(shown).toHaveText('一度目の見出し');
  await studio.undo();
  await expect(shown).toHaveText(before);
  await studio.saved();

  // Somebody else has saved in the meantime
  await publish();
  await page.waitForURL('**/publish');
  const { document } = await site.draft();
  const [home] = document.pages;
  await site.edit([
    {
      op: 'update_section',
      pageId: home!.id,
      sectionId: home!.sections[0]!.id,
      changes: { props: { heading: 'ほかの人の見出し' } },
    },
  ]);
  await page.goBack();
  await expect(shown).toHaveText('ほかの人の見出し');
  await expect(studio.conflict).toHaveCount(0);
});

test('without a connection a question holds up the way out', async ({ page }) => {
  const { studio, site, type, publish, shown, heading } = await work(page, '通信が切れたとき');
  const before = await heading();
  await cut(page);
  await type('届かない見出し');
  await publish();
  await expect(question(page)).toContainText('サーバーにつながりません');
  await expect(question(page).getByRole('button', { name: '編集に戻る' })).toBeFocused();
  await question(page).getByRole('button', { name: '編集に戻る' }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(shown).toHaveText('届かない見出し');
  expect(page.url()).toContain(`/sites/${site.siteId}`);

  // The connection comes back while the question is open: saved, and on the way
  await publish();
  await expect(question(page)).toBeVisible();
  await page.unroute('**/edits');
  await page.waitForURL('**/publish');
  expect(await heading()).toBe('届かない見出し');

  // Giving up a change is possible, but only when somebody says so
  await page.goBack();
  await studio.ready();
  await cut(page);
  await type('捨てる見出し');
  await publish();
  await question(page).getByRole('button', { name: '保存せずに移動' }).click();
  await page.waitForURL('**/publish');
  await page.unroute('**/edits');
  await page.goBack();
  await expect(shown).toHaveText('届かない見出し');
  await studio.saved();
  expect(await heading()).toBe('届かない見出し');
  expect(before).not.toBe('届かない見出し');
});

test('a change taken back after its answer got lost is gone on the server as well', async ({
  page,
}) => {
  const { studio, type, publish, shown, heading } = await work(page, '答えが届かないとき');
  const before = await heading();
  // It is saved, but the studio never hears of it
  await page.route('**/edits', async (r) => {
    await r.fetch();
    await r.abort('connectionfailed');
  });
  await type('打ち間違えた見出し');
  await page.keyboard.press('Enter');
  await expect.poll(heading).toBe('打ち間違えた見出し');
  await expect(page.getByTestId('offline-band')).toContainText('1件の変更');
  await studio.undo();
  await expect(shown).toHaveText(before);
  // Whether it arrived is still open, so it does not count as saved
  await publish();
  await expect(question(page)).toContainText('サーバーにつながりません');
  await page.unroute('**/edits');
  await page.waitForURL('**/publish');
  expect(await heading()).toBe(before);
});

test('the browser’s Back asks as well, and leads there afterwards', async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName === 'webkit',
    'After a held Back, WebKit has moved in its history all the same (see Leave.tsx)',
  );
  const { site, studio, type, publish, shown, heading } = await work(page, '戻るボタン');
  await publish();
  await page.waitForURL('**/publish');
  await page.getByRole('link', { name: '制作スタジオを開く' }).click();
  await studio.ready();
  await cut(page);
  await type('戻る前の見出し');
  back(page);
  await expect(question(page)).toBeVisible();
  await expect(shown).toHaveText('戻る前の見出し');
  await question(page).getByRole('button', { name: '編集に戻る' }).click();
  expect(page.url()).toMatch(new RegExp(`/sites/${site.siteId}$`));

  // The browser lets a page hold somebody only after they have done something on it again
  await shown.click();
  back(page);
  await expect(question(page)).toBeVisible();
  await page.unroute('**/edits');
  await page.waitForURL('**/publish');
  expect(await heading()).toBe('戻る前の見出し');
});

test('where a new page would be loaded, the browser itself asks', async ({ page }) => {
  const { site, type, shown, heading } = await work(page, '閉じる前');
  await cut(page);
  await type('閉じる前の見出し');
  const asked = page.waitForEvent('dialog');
  // From the studio, Back leads to the list by loading it anew
  back(page);
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await expect(shown).toHaveText('閉じる前の見出し');
  expect(page.url()).toContain(`/sites/${site.siteId}`);
  await page.unroute('**/edits');
  await expect.poll(heading, { timeout: 15_000 }).toBe('閉じる前の見出し');
});

test('a browser that cannot ask on Back still saves', async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { navigation?: unknown }).navigation;
  });
  const { studio, type, publish, heading } = await work(page, '聞けないブラウザー');
  await publish();
  await page.waitForURL('**/publish');
  await page.getByRole('link', { name: '制作スタジオを開く' }).click();
  await studio.ready();
  await type('打ちかけの見出し');
  await page.goBack();
  await page.waitForURL('**/publish');
  await expect.poll(heading).toBe('打ちかけの見出し');
});

test('a translation stays with its language, and leaves the studio only saved or given up', async ({
  page,
}) => {
  const { studio, site, publish } = await work(page, '訳を書く');
  const { document } = await site.draft();
  const key = `page:${document.pages[0]!.id}.title`;
  const languages = await studio.open('言語');
  for (const name of ['English', '한국어']) {
    await languages.getByRole('button', { name: '言語を追加' }).click();
    await page.getByRole('menuitem', { name }).click();
  }
  const item = languages.locator(`li.vx-tritem[data-key="${key}"]`);
  const field = item.getByRole('textbox');
  const choose = (lang: string) =>
    languages.locator(`li[data-lang="${lang}"] button.vx-row`).click();
  const english = async () => {
    const { translations } = (await site.draft()).document as SiteDocument;
    return translations?.en?.[key];
  };

  // Another language is chosen while the text is still being typed
  await choose('en');
  await field.fill('Our workshop');
  await choose('ko');
  await expect(field).toHaveValue('');
  await expect.poll(english).toMatchObject({ v: 'Our workshop', s: 'approved' });

  // Too long to be saved: the field says so, and nobody loses it by going elsewhere
  await choose('en');
  await languages.getByRole('checkbox', { name: 'すべての訳を表示' }).check();
  await field.fill('x'.repeat(201));
  await expect(item.getByRole('alert')).toHaveText(
    '200文字までにしてください（今は201文字です）。',
  );
  await choose('ko');
  await studio.closeSheets();
  await publish();
  await expect(question(page)).toContainText('訳が長すぎて保存できません');
  await question(page).getByRole('button', { name: '編集に戻る' }).click();
  await page.getByTestId('held-band').getByRole('button', { name: '訳を開く' }).click();
  await expect(field).toHaveValue('x'.repeat(201));
  await field.fill('The workshop');
  await expect(item.getByRole('alert')).toHaveCount(0);
  await studio.closeSheets();
  await publish();
  await page.waitForURL('**/publish');
  expect(await english()).toMatchObject({ v: 'The workshop', s: 'approved' });
});

test('Back that cannot be held leads away at once, and the change arrives later', async ({
  page,
  browserName,
}) => {
  // WebKit has to do without by itself
  if (browserName !== 'webkit')
    await page.addInitScript(() => {
      delete (window as { navigation?: unknown }).navigation;
    });
  const { studio, type, publish, heading } = await work(page, '戻ってからつながる');
  const before = await heading();
  await publish();
  await page.waitForURL('**/publish');
  await page.getByRole('link', { name: '制作スタジオを開く' }).click();
  await studio.ready();
  await cut(page);
  const failed = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/edits'));
  await type('つながらない間の見出し');
  await page.goBack();
  // One page back, not two
  await page.waitForURL('**/publish');
  await failed;
  await expect(question(page)).toHaveCount(0);
  expect(await heading()).toBe(before);

  // The studio is closed, but this window still has the change and sends it
  await page.unroute('**/edits');
  await expect.poll(heading, { timeout: 15_000 }).toBe('つながらない間の見出し');
});

test('a tab that goes to the background saves what is being typed', async ({ page }) => {
  const { type, heading } = await work(page, '別のアプリへ');
  await type('切り替える前の見出し');
  const sent = page.waitForRequest('**/edits', { timeout: 1500 });
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  // Without it the canvas waits three seconds for the next letter
  await sent;
  await expect.poll(heading).toBe('切り替える前の見出し');
});

test('the list of sites follows the name given in the studio', async ({ page }) => {
  const { studio } = await work(page, '前の名前');
  // The settings of the page are open while nothing is selected
  const form = await studio.open('設定');
  await form.getByLabel('サイト名', { exact: true }).fill('新しい名前');
  await page.locator('.vx-bar').getByRole('link', { name: 'サイト一覧へ戻る' }).click();
  await page.waitForURL(`**/app/${org.slug}`);
  await expect(page.getByRole('heading', { name: '新しい名前', level: 2 })).toBeVisible();
  await expect(page.getByRole('heading', { name: '前の名前', level: 2 })).toHaveCount(0);
});
