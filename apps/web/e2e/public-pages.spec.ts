import { expect, test, type Page } from '@playwright/test';
import { UI_LOCALES } from '../src/i18n/locales';
import { fill, textsOf } from '../src/marketing/texts';
import { SITE_STRINGS } from '../src/site-renderer/strings';
import { TEMPLATE_KEYS } from '../src/templates';
import { expectAccessible } from './axe';
import { apiSignUp, ask3d, expectNoHorizontalOverflow, ownAddress, uniqueEmail } from './helpers';
import { Studio } from './studio';

// The pages that anyone can open: what they say, where they lead, and that nobody is kept out

test.use(ownAddress(42, 43));

const ja = textsOf('ja');
/** The first screens of the templates are pictures of pages, and hidden from everybody but the eye. */
const PICTURES = ['.home-screen'];

/** Errors of the page itself. A software renderer complains about its own speed. */
function errorsOf(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/GL Driver Message|GPU stall/.test(m.text()))
      errors.push(m.text());
  });
  return errors;
}

for (const path of [
  '/ja',
  '/en',
  '/ko',
  '/ja/pricing',
  '/ko/pricing',
  '/ja/enterprise',
  '/ja/terms',
  '/en/privacy',
  '/ja/legal',
  '/ja/templates/shop',
  '/ko/templates/event',
])
  test(`${path} can be read and used by everybody`, async ({ page }) => {
    const errors = errorsOf(page);
    expect((await page.goto(path))!.status()).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', path.slice(1, 3));
    // The page on the canvas of the editor has a title of its own
    const title = page.locator('h1:not(.vx-studio h1)');
    await expect(title).toHaveCount(1);
    await expect(title).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectAccessible(page, { without: PICTURES });
    expect(errors).toEqual([]);
  });

test('a wrong address leads visitors home, and people with an account to their dashboard', async ({
  page,
}) => {
  const visit = async () => {
    expect((await page.goto('/ja/no-such-page'))!.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('ページが見つかりません');
    await expectNoHorizontalOverflow(page);
    await expectAccessible(page);
  };
  await visit();
  // The logo is the other way there
  await expect(page.getByRole('main').getByRole('link')).toHaveText('トップページを開く');
  // This page can take the place of any other, so its styles come with every one: not those of the workspace
  await page.goto('/ja');
  const workspace = await page.evaluate(() =>
    [...document.styleSheets].some((sheet) =>
      [...sheet.cssRules].some((rule) => rule.cssText.startsWith('.adm-')),
    ),
  );
  expect(workspace).toBe(false);

  const { org } = await apiSignUp(page.request, '道に迷った会社');
  await visit();
  await page.getByRole('main').getByRole('link', { name: '管理画面を開く' }).click();
  await page.waitForURL(`**/app/${org.slug}`);
});

test('search engines and shared links get an address, a title and a picture for each language', async ({
  page,
  request,
  baseURL,
}) => {
  const meta = (name: string) =>
    page.locator(`meta[property="${name}"]`).first().getAttribute('content');
  for (const path of ['', '/pricing', `/templates/${TEMPLATE_KEYS[0]}`]) {
    await page.goto(`/ko${path}`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${baseURL}/ko${path}`,
    );
    for (const l of UI_LOCALES)
      await expect(page.locator(`link[rel="alternate"][hreflang="${l}"]`)).toHaveAttribute(
        'href',
        `${baseURL}/${l}${path}`,
      );
    expect(await meta('og:title')).toBeTruthy();
    const picture = await request.get((await meta('og:image'))!);
    expect(picture.status()).toBe(200);
    expect(picture.headers()).toMatchObject({
      'content-type': 'image/jpeg',
      'cross-origin-resource-policy': 'cross-origin',
      'cache-control': 'public, max-age=31536000, immutable',
    });
  }
  const map = await (await request.get('/sitemap.xml')).text();
  for (const key of TEMPLATE_KEYS)
    expect(map).toContain(`<loc>${baseURL}/ja/templates/${key}</loc>`);
  // Only the real site wants to be found
  expect(await (await request.get('/robots.txt')).text()).toMatch(/Disallow: \/\s*$/m);
});

test('a language once chosen stays, on this page and on the next', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1')).toContainText(ja.stage.heading.split('\n')[0]!);
  await page.locator('.mk-lang summary').click();
  await page.locator('.mk-lang').getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('/pricing');
  await expect(page).toHaveTitle(new RegExp(textsOf('en').pricingPage.title));
});

test('a yearly plan chosen on the pricing page is bought right after sign-up', async ({ page }) => {
  await page.goto('/ja/pricing');
  const plan = page.getByRole('region', { name: 'Personal' });
  await expect(plan).toContainText('1,980');
  await page.getByRole('radio', { name: ja.plans.year }).check();
  await expect(plan).toContainText('17,760');
  await plan.getByRole('link', { name: fill(ja.plans.choose, { plan: 'Personal' }) }).click();
  await expect(page).toHaveURL(/\/signup\?next=/);
  expect(new URL(page.url()).searchParams.get('next')).toBe('/app?plan=personal&every=year');

  await expect(page.getByText('この後、Personal（年払い）の申し込みに進みます。')).toBeVisible();
  await expect(page.getByRole('link', { name: '利用規約' })).toHaveAttribute('href', '/terms');
  await page.getByLabel('お名前').fill('試験 太郎');
  await page.getByLabel('会社・団体名').fill('料金から来た会社');
  await page.getByLabel('メールアドレス').fill(uniqueEmail('pricing'));
  await page.getByLabel('パスワード（10文字以上）').fill('correct-horse-battery-9');
  await page.getByRole('button', { name: 'アカウントを作成' }).click();

  await page.waitForURL(/\/billing\?plan=personal&every=year$/);
  await expect(page.getByRole('radio', { name: '年払い' })).toBeChecked();
  const chosen = page.getByTestId('plan-personal');
  await expect(chosen).toBeInViewport();
  await chosen.getByRole('button', { name: 'Personalを申し込む' }).click();
  await page.waitForURL(/\/checkout\/cs_test_/);
  await page.getByRole('button', { name: '支払う（有効なテストカード）' }).click();
  await expect(page.getByTestId('billing-plan')).toHaveText('Personal（年払い）');
});

test('a form answers in the language of its page', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'vx_ui_locale', value: 'ja', url: baseURL! }]);
  await page.goto('/en/enterprise');
  const { form } = textsOf('en').enterprise;
  await page.getByLabel(form.company).fill('Example Inc.');
  await page.getByLabel(form.name).fill('Test Person');
  await page.getByLabel(form.email).fill(uniqueEmail('inquiry'));
  await page.getByLabel(form.message).fill('30 sites, <b>please</b>');
  await page.getByRole('button', { name: form.submit }).click();
  await expect(page.locator('form [role=alert]')).toContainText('HTML tags cannot be sent');
  await page.getByLabel(form.message).fill('30 sites, please');
  await page.getByRole('button', { name: form.submit }).click();
  await expect(page.getByRole('status')).toContainText(form.sent);
});

test('a template opens as a whole site, and from there in the editor', async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto('/ja');
  await page
    .locator('#templates')
    .getByRole('link', { name: ja.templates.names.shop, exact: true })
    .click();
  await expect(page).toHaveURL(/\/ja\/templates\/shop$/);
  // This browser has no graphics chip: the picture stays until somebody asks for the 3D
  const scene = page.locator('.site-scene').first();
  await expect(scene).toHaveAttribute('data-scene-reason', 'on-request');
  await expect(scene.locator('img').first()).toBeVisible();
  await scene.getByRole('button', { name: SITE_STRINGS.ja.scene.start }).click();
  await expect(scene).toHaveAttribute('data-scene-state', 'ready', { timeout: 15_000 });
  await expect(scene.locator('.site-scene__stage')).toBeFocused();
  await page.getByRole('link', { name: ja.demo.use }).click();
  await expect(page).toHaveURL(/\/try\?template=shop$/);
  const studio = new Studio(page);
  await studio.ready();
  await expect(studio.preview.locator('h1')).toContainText('今月のお茶を');
  expect(errors).toEqual([]);
});

test('scrolling steps back from the first view into the editor, and what is made there goes on', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Phones see a picture of the editor');
  test.setTimeout(90_000);
  await ask3d(page);
  const errors = errorsOf(page);
  await page.goto('/ja');
  const stage = page.locator('.home-stage');
  await expect(stage).toHaveAttribute('data-live', '', { timeout: 30_000 });
  await expect(stage).toHaveAttribute('data-at', 'first');
  await page.getByRole('link', { name: ja.stage.openEditor }).first().click();
  await expect(stage).toHaveAttribute('data-at', 'open', { timeout: 15_000 });
  const studio = new Studio(page);
  await studio.ready();

  const heading = studio.preview.locator('h1');
  await heading.dblclick();
  await page.getByTestId('inline-editor').fill('回る看板');
  await page.keyboard.press('Enter');
  await expect(heading).toHaveText('回る看板');
  // Going up again shows the page as it is now
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(stage).toHaveAttribute('data-at', 'first', { timeout: 15_000 });
  await expect(page.locator('.home-stage__first h1')).toHaveText('回る看板');

  await page.getByRole('link', { name: ja.stage.openEditor }).first().click();
  await expect(stage).toHaveAttribute('data-at', 'open', { timeout: 15_000 });
  await page.getByRole('link', { name: ja.stage.keep }).click();
  await expect(page).toHaveURL(/\/signup/);
  expect(errors).toEqual([]);
});

test('phones see a picture of the editor, which opens the editor', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'desktop', 'Computers have the editor itself');
  await page.goto('/ja');
  // The narrow window of these tests has a mouse, but no room for the editor
  const shown = page.getByRole('link', { name: ja.editor.alt });
  await shown.scrollIntoViewIfNeeded();
  await expect
    .poll(() => shown.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBe(780);
  await shown.click();
  await expect(page).toHaveURL(/\/try\?template=shop$/);
  await new Studio(page).ready();
});

test('without JavaScript everything can still be read, and every link works', async ({
  browser,
  baseURL,
}, testInfo) => {
  const context = await browser.newContext({
    ...testInfo.project.use,
    baseURL,
    javaScriptEnabled: false,
  });
  const page = await context.newPage();
  await page.goto('/ja');
  const editor = ja.editor[testInfo.project.name === 'desktop' ? 'wide' : 'phone'];
  for (const { heading } of [editor, ja.templates, ja.publishing, ja.operations, ja.plans])
    await expect(
      page.getByRole('heading', { name: heading.replace(/\n/g, ' '), exact: false }).first(),
    ).toBeVisible();
  await page.locator('details').last().locator('summary').click();
  await expect(page.locator('details').last().locator('p').first()).toBeVisible();
  await page
    .locator('#templates')
    .getByRole('link', { name: ja.templates.names.event, exact: true })
    .click();
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('.site-scene img').first()).toBeVisible();
  await context.close();
});
