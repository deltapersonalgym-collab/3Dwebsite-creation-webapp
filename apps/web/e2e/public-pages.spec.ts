import { expect, test, type Locator, type Page } from '@playwright/test';
import { UI_LOCALES } from '../src/i18n/locales';
import { fill, textsOf } from '../src/marketing/texts';
import { SITE_STRINGS } from '../src/site-renderer/strings';
import { TEMPLATE_KEYS } from '../src/templates';
import { PNG_1x1 } from '../test/factories';
import { expectAccessible } from './axe';
import {
  apiSignUp,
  ask3d,
  expectNoHorizontalOverflow,
  overlaps,
  ownAddress,
  PASSWORD,
  settled,
  uniqueEmail,
  withoutChip,
} from './helpers';
import { Studio } from './studio';

// The pages that anyone can open: what they say, where they lead, and that nobody is kept out

test.use(ownAddress(42, 43));
test.beforeEach(({ context }) => withoutChip(context));

const ja = textsOf('ja');
/** The first screens of the templates are pictures of pages, and hidden from everybody but the eye. */
const PICTURES = ['.home-screen'];

/**
 * What is no error of the page: a software renderer complains about its own speed, and Firefox about typefaces that it
 * cancelled itself (NS_BINDING_ABORTED) because somebody followed a link meanwhile.
 */
const NOISE =
  /GL Driver Message|GPU stall|downloadable font: download failed .+ status=2152398850/s;

function errorsOf(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !NOISE.test(m.text())) errors.push(m.text());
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
  await expect(page.locator('h1')).toContainText(ja.stage.brief.heading.split('\n')[0]!);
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

const SCRIPTS = '**/_next/static/**/*.js';

test('a form waits for the scripts of its page, and keeps what was typed until then', async ({
  page,
  request,
}) => {
  const email = uniqueEmail('early');
  await apiSignUp(request, '早い会社', { email });
  let run = () => {};
  const slow = new Promise<void>((done) => {
    run = done;
  });
  await page.route(SCRIPTS, async (route) => {
    await slow;
    await route.continue();
  });
  const address = '/login?next=%2Fapp%2Faccount';
  await page.goto(address, { waitUntil: 'commit' });
  const password = page.getByLabel('パスワード');
  const send = page.getByRole('button', { name: 'ログイン' });
  await page.getByLabel('メールアドレス').fill(email);
  await password.fill(PASSWORD);
  await expect(send).toBeDisabled();
  await password.press('Enter');
  await expect(password).toHaveValue(PASSWORD);
  await expect(page).toHaveURL(address);
  run();
  await send.click();
  await page.waitForURL('**/app/account');
});

test('a form that the browser sends by itself brings its page again, with nothing in the address', async ({
  page,
}) => {
  await page.route(SCRIPTS, (route) => route.abort());
  for (const [address, lang] of [
    ['/login?next=%2Fapp%2Faccount', 'ja'],
    ['/signup?next=%2Fapp%2Faccount', 'ja'],
    ['/reset-password?token=abc', 'ja'],
    ['/en/enterprise', 'en'],
  ] as const) {
    await page.goto(address);
    for (const field of await page.locator('form :is(input, textarea):visible').all())
      await field.fill('someone@example.com');
    const answer = page.waitForResponse((r) => r.request().isNavigationRequest());
    // Past the button, like some password managers
    await page.locator('form').evaluate((form: HTMLFormElement) => form.submit());
    expect((await answer).request().method()).toBe('POST');
    expect((await answer).status(), address).toBe(200);
    await expect(page).toHaveURL(address);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.locator('form [type=submit]')).toBeDisabled();
  }
});

test('a template opens as a whole site, and from there in the editor', async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto('/ja');
  await page
    .locator('#templates')
    .getByRole('link', { name: ja.templates.names.shop, exact: true })
    .click();
  await expect(page).toHaveURL(/\/ja\/templates\/shop$/, { timeout: 15_000 });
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

test('typefaces that do not arrive are no error of the page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Safari cancels them like this when somebody follows a link meanwhile
  await page.route(/\/fonts\/.+\.css$/, (route) => route.abort());
  await page.goto('/ja');
  const lost = page.waitForEvent('requestfailed', (r) => r.url().endsWith('.css'));
  await page.locator('.home-index').scrollIntoViewIfNeeded();
  await lost;
  const shop = page
    .locator('#templates')
    .getByRole('link', { name: ja.templates.names.shop, exact: true });
  await shop.click();
  await expect(page).toHaveURL(/\/ja\/templates\/shop$/);
  expect(errors).toEqual([]);
});

test('on a tablet the subject of a page and its text keep clear of each other', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'One browser is enough: the test sets the sizes');
  test.setTimeout(90_000);
  /** Which picture is there, and where the room of the subject ends and the heading begins */
  const look = () =>
    page.evaluate(() => {
      const box = (name: string) => document.querySelector(name)!.getBoundingClientRect();
      const picture = document.querySelector<HTMLImageElement>('.site-scene__poster img')!;
      const [room, heading] = [box('.site-scene__poster'), box('.site-hero__heading')];
      return {
        kind: /[-/](wide|phone)-/.exec(picture.currentSrc)?.[1],
        below: heading.top >= room.bottom - 1,
        // The composition of a wide screen has the subject to the right of the text
        across: Math.round((picture.getBoundingClientRect().width / innerWidth) * 100) / 100,
      };
    });
  for (const key of TEMPLATE_KEYS) {
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.goto(`/ja/templates/${key}`);
    const upright = await look();
    expect([key, upright.kind]).toEqual([key, 'phone']);
    // The picture of a story fills the screen behind all of its texts
    if (key !== 'story') expect([key, upright.below]).toEqual([key, true]);
    await expectNoHorizontalOverflow(page);

    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(async () => {
      expect((await look()).kind).toBe('wide');
    }).toPass();
    if (key !== 'showroom') {
      // As much of the scene as on a screen of 1440 x 900 (and the bar of the demo), smaller
      const narrow = (await look()).across;
      await page.setViewportSize({ width: 1440, height: 960 });
      expect([key, (await look()).across]).toEqual([key, narrow]);
    }
  }

  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/ja');
  expect(await look()).toMatchObject({ kind: 'phone', below: true });
  // Further down a story fills the window: its texts stand at the lower edge there, too
  const story = page.locator('.home-pictures .site-story');
  await story.evaluate((e) => e.scrollIntoView({ behavior: 'instant' }));
  await expect(story.locator('.site-scene__poster img')).toHaveJSProperty('complete', true);
  const at = await story.evaluate((e) => ({
    picture: /[-/](wide|phone)-/.exec(e.querySelector('img')!.currentSrc)?.[1],
    heading: e.querySelector('h2')!.getBoundingClientRect().top / innerHeight,
  }));
  expect(at.picture).toBe('phone');
  expect(at.heading).toBeGreaterThan(0.6);
});

test('the names of the exhibits keep clear of texts and buttons while there is no 3D yet', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'One browser is enough: the test sets the sizes');
  test.setTimeout(90_000);
  const sizes = [
    [390, 844],
    [390, 664],
    [820, 1180],
    [1024, 768],
    [1440, 900],
  ] as const;
  for (const lang of ['ja', 'en', 'ko'])
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.goto(`/${lang}/templates/showroom`);
      const first = page.locator('.site-stage').first();
      await expect(first.locator('.site-scene__button--start')).toBeVisible();
      await expect(first.locator('.site-scene__hotspot').first()).toBeVisible();
      const met = await overlaps(
        first,
        '.site-scene__hotspot',
        '.site-hero h1, .site-hero p, .site-hero .site-btn, .site-scene__button--start',
      );
      expect([lang, width, height, met]).toEqual([lang, width, height, []]);
    }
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

  // The solid is taken hold of already. The tools for it leave the texts and the buttons of the page free
  const size = page.viewportSize()!;
  for (const [width, height] of [
    [1024, 768],
    [1280, 720],
    [size.width, size.height],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('.vx-actionbar')).toBeVisible({ timeout: 20_000 });
    await settled(page.locator('.vx-actionbar'));
    const met = await overlaps(
      page.locator('.home-stage__studio'),
      '.vx-actionbar, .vx-hint',
      '.site-hero h1, .site-hero p, .site-btn',
    );
    expect([width, height, met]).toEqual([width, height, []]);
    // The way to it is as long as the window is high. The studio stays open all the same
    await expect(stage).toHaveAttribute('data-at', 'open');
  }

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

test('the editor of the front page begins with its solid, but not for whoever is at work there already', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Phones see a picture of the editor');
  test.setTimeout(120_000);
  const studio = new Studio(page);
  const solid = studio.panel('設定').getByRole('heading', { name: '3D演出 voxigon' });
  await ask3d(page);
  const open = async () => {
    await page.goto('/ja');
    const stage = page.locator('.home-stage');
    await expect(stage).toHaveAttribute('data-live', '', { timeout: 30_000 });
    await page.evaluate(() => scrollTo({ top: innerHeight * 1.3, behavior: 'instant' }));
    return stage;
  };
  await expect(await open()).toHaveAttribute('data-at', 'open', { timeout: 15_000 });
  await expect(solid).toBeVisible({ timeout: 20_000 });

  // The solid still turns by itself. On slow computers only the page itself is quick enough to come before its end
  await (
    await open()
  ).evaluate(async (stage: HTMLElement) => {
    const frame = () => new Promise(requestAnimationFrame);
    while (stage.dataset.at !== 'open') await frame();
    await frame();
    stage.querySelector<HTMLElement>('ol[aria-label="セクション一覧"] .vx-row__select')!.click();
  });
  await expect(studio.section(0)).toHaveAttribute('data-selected', 'true');
  const heading = studio.panel('設定').getByLabel('見出し', { exact: true });
  await heading.focus();
  // Longer than it turns
  await page.waitForTimeout(5000);
  await expect(heading).toBeFocused();
  await expect(studio.section(0)).toHaveAttribute('data-selected', 'true');
  await expect(solid).toHaveCount(0);
});

test('without a graphics chip the 3D of the front page starts when somebody asks for it', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto('/ja');
  const [first, pictures] = [page.locator('.home-stage'), page.locator('#pictures')].map((part) =>
    part.locator('.site-scene'),
  ) as [Locator, Locator];
  await expect(first).toHaveAttribute('data-scene-reason', 'on-request');
  const start = { name: SITE_STRINGS.ja.scene.start };
  await first.getByRole('button', start).click();
  await expect(first).toHaveAttribute('data-scene-state', 'ready', { timeout: 30_000 });
  await expect(first.getByRole('button', start)).toHaveCount(0);
  // Asked for once, it runs further down as well
  await pictures.evaluate((e) => e.scrollIntoView({ behavior: 'instant' }));
  await expect(pictures).toHaveAttribute('data-scene-state', 'ready', { timeout: 30_000 });
});

test('what somebody reads on the front page stays where it is when the scripts arrive', async ({
  page,
}) => {
  let run = () => {};
  const slow = new Promise<void>((done) => {
    run = done;
  });
  await page.route(SCRIPTS, async (route) => {
    await slow;
    await route.continue();
  });
  await page.goto('/ja', { waitUntil: 'commit' });
  const link = page
    .locator('#templates')
    .getByRole('link', { name: ja.templates.names.shop, exact: true });
  const top = () => link.evaluate((e) => Math.round(e.getBoundingClientRect().top));
  await link.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const before = await top();
  run();
  await expect(page.locator('.home-stage')).toHaveAttribute('data-mode', 'view');
  // Browsers that do it themselves need the next frame for it
  await expect.poll(async () => Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
});

test('whoever has signed in is led to the workspace instead of the sign-up', async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([{ name: 'vx_session', value: 'of-somebody', url: baseURL! }]);
  await page.goto('/ja');
  for (const part of ['.mk-top', '.home-stage__first', '.home-closing']) {
    const lead = page.locator(part).locator('.mk-button--main, .site-btn--primary');
    await expect(lead, part).toHaveText(/ワークスペース/);
    await expect(lead, part).toHaveAttribute('href', '/app');
    await expect(page.locator(part).getByText(ja.header.start), part).toHaveCount(0);
  }
});

test('a picture chosen on the front page is put into the 3D, or the page says why not', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const choose = async () => {
    await page.goto('/ja');
    const part = page.locator('#pictures');
    await part.evaluate((e) => e.scrollIntoView({ behavior: 'instant' }));
    const file = { name: 'mine.png', mimeType: 'image/png', buffer: PNG_1x1 };
    await part.locator('input[type=file]').setInputFiles(file);
    return part;
  };
  const part = await choose();
  await expect(part.getByText(ja.pictures.again)).toBeVisible();
  await expect(part.locator('.site-scene')).toHaveAttribute('data-scene-state', 'ready', {
    timeout: 30_000,
  });
  await expect(part.getByRole('alert')).toHaveCount(0);

  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply: (get, canvas, args) =>
        /webgl/.test(args[0]) ? null : Reflect.apply(get, canvas, args),
    });
  });
  await expect((await choose()).getByRole('alert')).toHaveText(ja.pictures.no3d);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('the menu closes with a link, a tap beside it and Escape', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'desktop', 'Wide windows show the links themselves');
    await page.goto('/ja');
    const menu = page.locator('.mk-top__menu');
    const [button, links] = [menu.locator('summary'), menu.getByRole('navigation')];
    await button.tap();
    await expect(links).toBeVisible();
    await links.getByRole('link', { name: ja.header.templates }).tap();
    await expect(page).toHaveURL(/#templates$/);
    await expect(links).toBeHidden();
    await expect(page.locator('#templates')).toBeInViewport();

    await button.tap();
    await expect(links).toBeVisible();
    // On the margin of the page, where no link is
    await page.touchscreen.tap(4, 600);
    await expect(links).toBeHidden();

    await button.tap();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    await expect(links).toBeHidden();
    await expect(button).toBeFocused();

    // One menu at a time
    await button.tap();
    await page.locator('.mk-lang summary').tap();
    await expect(links).toBeHidden();
    await expect(page.locator('.mk-lang ul')).toBeVisible();
  });

  test('the menu of a site closes again without a page having been chosen', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name === 'desktop', 'Wide windows show the links themselves');
    await page.goto('/ja/templates/corporate');
    const open = page.getByRole('button', { name: 'メニューを開く', exact: true });
    const close = page.getByRole('button', { name: 'メニューを閉じる', exact: true });
    const links = page.getByRole('navigation', { name: 'サイト内' }).getByRole('link');
    await expect(close).toBeHidden();
    const before = (await open.boundingBox())!;
    await open.tap();
    await expect(links).toHaveCount(3);
    for (const link of await links.all()) await expect(link).toBeInViewport({ ratio: 1 });
    // It covers the button that opened it, and has its own in the same place
    expect(await close.boundingBox()).toEqual(before);
    await close.tap();
    await expect(links.first()).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();

    await open.press('Enter');
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(links.first()).toBeHidden();
    await expect(open).toBeFocused();
  });

  test('everything that is pressed is at least 44 pixels high', async ({ page }) => {
    test.setTimeout(60_000);
    for (const path of [
      '/ja',
      '/en',
      '/ko/pricing',
      '/ja/enterprise',
      '/ja/terms',
      '/ja/templates/shop',
      '/login',
      '/signup',
    ]) {
      await page.goto(path);
      await expectNoHorizontalOverflow(page);
      const low = await page.evaluate(() => {
        for (const menu of document.querySelectorAll('details')) menu.open = true;
        return [...document.querySelectorAll('a[href], button, summary, select, label:has(input)')]
          .filter((e) => {
            // Skip links, and pages in pictures. The name of a template is the same link as its picture
            if (e.matches('.mk-skip, .home-index__name') || e.closest('.home-screen')) return false;
            // The site in the demo has its own sizes, apart from its 3D
            if (e.closest('.demo .site-root') && !e.matches('.site-scene__button')) return false;
            // A link in a sentence is as high as its line
            const inline = e.matches('a') && getComputedStyle(e).display === 'inline';
            const { width, height } = e.getBoundingClientRect();
            return width > 0 && height > 0 && height < 43.5 && !(inline && e.closest('p, li, dd'));
          })
          .map((e) => `${e.textContent || e.className} ${e.getBoundingClientRect().height}`);
      });
      expect([path, low]).toEqual([path, []]);
    }
  });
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
