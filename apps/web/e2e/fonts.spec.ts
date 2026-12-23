import { expect, test, type Page } from '@playwright/test';
import { textsOf } from '../src/marketing/texts';
import {
  apiSignUp,
  ask3d,
  expectNoHorizontalOverflow,
  fetchSite,
  layoutShift,
  SiteApi,
  snap,
  trackLayoutShift,
} from './helpers';
import { Studio } from './studio';

// Typefaces of the sites: chosen from a list that shows them, at once on the page in the studio, and cut to
// the letters of the page when it is published (T-119).

test.use({
  // Sign-ups are counted by address. An address of its own leaves the other files theirs
  // eslint-disable-next-line no-empty-pattern -- Playwright reads the names of the fixtures from it
  extraHTTPHeaders: async ({}, use, info) =>
    use({ 'x-forwarded-for': info.project.name === 'desktop' ? '203.0.113.19' : '203.0.113.29' }),
});

/** Everything a page asks for from now on. */
function watch(page: Page) {
  const urls: URL[] = [];
  let bytes = 0;
  page.on('request', (r) => {
    if (r.url().startsWith('http')) urls.push(new URL(r.url()));
  });
  page.on('requestfinished', async (r) => {
    if (/\.woff2?$/.test(r.url())) bytes += (await r.sizes()).responseBodySize;
  });
  return {
    hosts: () => [...new Set(urls.map((u) => u.host))],
    /** Files of the typefaces of sites by their ending. The app has its own ones elsewhere. */
    files: (ending: string) =>
      urls
        .map((u) => u.pathname)
        .filter((p) => /^\/(fonts\/\d|_m\/)/.test(p) && p.endsWith(ending)),
    bytes: () => bytes,
  };
}

/** The typefaces that the browser really draws a text with: ours by their names, those of the device as "device". */
async function facesOf(page: Page, selector: string): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    const names = fonts.map((f) => (f.isCustomFont ? f.familyName : 'device'));
    return [...new Set(names)].sort();
  } finally {
    await cdp.detach();
  }
}
const canvas = '[data-testid="preview"] .site-root';

/** Lets the typefaces come late, so that a page is seen without them first. */
const delayTypefaces = (page: Page) =>
  page.route('**/*.woff2', async (route) => {
    await new Promise((done) => setTimeout(done, 700));
    await route.continue();
  });
/** Waits until they are there and the page shows them. */
const typefacesShown = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });

test('a typeface: seen in the list, at once on the page, and published with the letters in use', async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const { org } = await apiSignUp(request, '書体の確認');
  await page.context().addCookies((await request.storageState()).cookies);
  const site = await SiteApi.create(page.request, org.id, '灯台デザイン');
  const typography = async () => {
    const { document } = await site.draft();
    return (document.theme as { typography: Record<string, unknown> }).typography;
  };
  const app = watch(page);
  await page.goto(`/app/${org.slug}/sites/${site.siteId}`);
  const studio = new Studio(page);
  await studio.ready();
  // A new site uses the typefaces of the device and loads none
  expect(await facesOf(page, `${canvas} h1`)).toEqual(['device']);
  expect(app.files('')).toEqual([]);
  const title = (await page.locator(`${canvas} h1`).elementHandle())!;

  // Every typeface in the list shows itself, with a few small files
  const design = await studio.open('デザイン');
  const button = design.getByRole('button', { name: /^見出しの書体/ });
  await button.click();
  const list = page.getByRole('listbox', { name: '見出しの書体' });
  await expect(list.getByRole('option', { name: '端末のゴシック' })).toBeFocused();
  const options = list.getByRole('option');
  await expect(options).toHaveCount(13);
  for (const name of ['くせのないゴシック', '文芸書の明朝', '極太のゴシック']) {
    const row = list.getByRole('option', { name });
    await row.evaluate((el) => el.setAttribute('data-look', ''));
    await expect.poll(() => facesOf(page, '[data-look] .vx-face')).not.toContain('device');
    await row.evaluate((el) => el.removeAttribute('data-look'));
  }
  // The list has opened under the pointer. Nobody has shown an interest in the row that lies there now
  await page.waitForTimeout(400);
  const forThePage = (face: string) =>
    app.files('.woff').filter((f) => f.includes(`/${face}`) && !f.endsWith('-ja.woff'));
  expect(forThePage('')).toEqual([]);
  expect(app.bytes()).toBeLessThan(60 * 1024);
  await expectNoHorizontalOverflow(page);
  await snap(page, 'fonts-list', { mobile: true });

  // With the keyboard: the first one, two further down, and back to the button
  await page.keyboard.press('Home');
  await expect(options.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => facesOf(page, `${canvas} h1`)).toEqual(['vx calm-ja-700']);
  // It is still the same page, and what moves on it goes on
  expect(await title.evaluate((el) => el.isConnected)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(button).toBeFocused();

  // With the mouse: the letters are on their way before the click. The list stays open for the next try
  await button.click();
  const mincho = list.getByRole('option', { name: '端正な明朝' });
  await mincho.hover();
  await expect.poll(() => forThePage('classic-ja-700').length).toBeGreaterThan(0);
  await mincho.click();
  await expect.poll(() => facesOf(page, `${canvas} h1`)).toEqual(['vx classic-ja-700']);
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');

  // The weights are those of the typeface. One that it does not have stays in the document
  const weight = design.getByLabel('見出しの太さ', { exact: true });
  await expect(weight.locator('option')).toHaveText(['400', '500', '600', '700', '900']);
  await weight.selectOption('600');
  await expect.poll(() => facesOf(page, `${canvas} h1`)).toEqual(['vx classic-ja-600']);
  await button.click();
  await list.getByRole('option', { name: '極太のゴシック' }).click();
  await expect.poll(() => facesOf(page, `${canvas} h1`)).toEqual(['vx heavy-ja-900']);
  await expect(weight).toHaveValue('900');
  await studio.saved();
  expect(await typography()).toMatchObject({ headingFont: 'dela', headingWeight: 600 });
  await list.getByRole('option', { name: '端正な明朝' }).click();
  await expect(weight).toHaveValue('600');
  await page.keyboard.press('Escape');

  // Typefaces for headings are not offered for text
  await design.getByRole('button', { name: /^本文の書体/ }).click();
  const texts = page.getByRole('listbox', { name: '本文の書体' });
  await expect(texts.getByRole('option')).toHaveCount(11);
  await texts.getByRole('option', { name: '読みやすいゴシック' }).click();
  await expect.poll(() => facesOf(page, `${canvas} p`)).toEqual(['vx legible-ja-400']);
  await page.keyboard.press('Escape');

  // Letters that the page did not have so far, without loading it again
  const heading = '薔薇と麒麟の灯台';
  await studio.editSection(0, '見出し', heading);
  await studio.closeSheets();
  await expect(page.locator(`${canvas} h1`)).toHaveText(heading);
  await expect.poll(() => facesOf(page, `${canvas} h1`)).toEqual(['vx classic-ja-600']);
  await snap(page, 'fonts-canvas', { mobile: true });
  await studio.saved();

  // The page without the editor, and its picture in the list of sites
  const preview = await studio.openPreview();
  await expect.poll(() => facesOf(preview, '.site-root h1')).toEqual(['vx classic-ja-600']);
  await preview.close();
  await page.goto(`/app/${org.slug}`);
  await expect.poll(() => facesOf(page, '.vx-sitethumb h1')).toEqual(['vx classic-ja-600']);
  expect(app.hosts()).toEqual([new URL(page.url()).host]);

  // Published: the same typefaces, in small files from the host of the site and from nowhere else
  await page.goto(`/app/${org.slug}/sites/${site.siteId}/publish`);
  await page.getByRole('button', { name: '公開する', exact: true }).click();
  await expect(page.locator('.adm-alert--ok[role="status"]')).toContainText('配信しました', {
    timeout: 30_000,
  });
  const url = (await page.getByTestId('public-url').getAttribute('href'))!;
  const context = await browser.newContext({
    locale: 'ja-JP',
    viewport: page.viewportSize(),
    extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.119' },
  });
  await trackLayoutShift(context);
  const visitor = await context.newPage();
  const seen = watch(visitor);
  await delayTypefaces(visitor);
  await expect
    .poll(async () => {
      await visitor.goto(url);
      return visitor.getByRole('heading', { level: 1 }).textContent();
    })
    .toBe(heading);
  await typefacesShown(visitor);
  expect(await facesOf(visitor, '.site-root h1')).toEqual(['vx classic-ja-600']);
  expect(await facesOf(visitor, '.site-root p')).toEqual(['vx legible-ja-400']);
  expect(await layoutShift(visitor)).toBeLessThan(0.02);
  const files = new Set(seen.files('.woff2'));
  expect(files.size).toBeGreaterThan(1);
  expect(files.size).toBeLessThan(7);
  expect(seen.bytes()).toBeLessThan(80 * 1024);
  expect(seen.hosts()).toEqual([new URL(url).host]);
  await snap(visitor, 'fonts-published', { mobile: true });
  const [file] = files;
  const { headers } = await fetchSite(new URL(file!, url).href);
  expect(headers).toMatchObject({
    'content-type': 'font/woff2',
    'cache-control': expect.stringContaining('immutable'),
  });
  await context.close();
});

test('a published page stays where it is when its typefaces arrive late', async ({
  browser,
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { org } = await apiSignUp(request, '遅い回線');
  const sites = `/api/v1/orgs/${org.id}/sites`;
  // Hangul is narrower in this typeface than in those of the devices, by up to 14 %
  for (const [lang, face] of [
    ['ja', 'vx calm-ja-700'],
    ['en', 'vx calm-la-700'],
    ['ko', 'vx clear-ko-700'],
  ] as const) {
    const data = { name: 'Lighthouse', lang, template: 'corporate' };
    const { site } = await (await request.post(sites, { data })).json();
    const api = new SiteApi(request, org.id, site.id);
    await api.draft();
    const typography = { headingFont: 'zen-kaku', bodyFont: 'zen-kaku' };
    await api.edit([{ op: 'update_theme', changes: { typography } }]);
    const published = await request.post(`${sites}/${site.id}/publications`, {
      data: { requestId: `late-typefaces-${lang}`, revisionId: api.head },
    });
    expect(published.status(), await published.text()).toBe(202);
    const { subdomainUrl } = await (
      await request.get(`${sites}/${site.id}/publish-settings`)
    ).json();
    await expect
      .poll(async () => (await fetchSite(subdomainUrl)).status, { timeout: 30_000 })
      .toBe(200);

    const context = await browser.newContext({ viewport: page.viewportSize() });
    await trackLayoutShift(context);
    const visitor = await context.newPage();
    await delayTypefaces(visitor);
    // Files of the first screen are part of what a page waits for before it counts as loaded
    await visitor.goto(subdomainUrl, { waitUntil: 'domcontentloaded' });
    expect(await facesOf(visitor, '.site-root h1'), lang).toEqual(['device']);
    await typefacesShown(visitor);
    const faces = await facesOf(visitor, '.site-root h1');
    expect(faces, lang).toContain(face);
    expect(faces, lang).not.toContain('device');
    expect(await layoutShift(visitor), lang).toBeLessThan(0.02);
    await context.close();
  }
});

test('the templates come in their typefaces, cut to their letters', async ({ page, request }) => {
  const { org } = await apiSignUp(request, 'あなたの会社');
  await page.context().addCookies((await request.storageState()).cookies);
  const gallery = watch(page);
  await page.goto(`/app/${org.slug}`);
  const card = (name: string) => page.getByRole('button', { name: `${name}の見本を開く` });
  await expect(card('製品の発表')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const headings = page.locator('.vx-sitethumb h1');
  await expect(headings).toHaveCount(9);
  const faces = [];
  for (let i = 0; i < 8; i++) {
    await headings.nth(i).evaluate((el) => {
      document.querySelector('[data-look]')?.removeAttribute('data-look');
      el.setAttribute('data-look', '');
      el.scrollIntoView();
    });
    await expect.poll(() => facesOf(page, '[data-look]')).not.toContain('device');
    faces.push(...(await facesOf(page, '[data-look]')));
  }
  // Two of them share their Japanese typeface and differ in the Latin one
  expect(new Set(faces).size).toBe(7);
  expect(gallery.files('.css')).toHaveLength(1);
  expect(gallery.files('.woff')).toEqual([]);
  expect(gallery.files('.woff2').length).toBeLessThan(25);
  expect(gallery.bytes()).toBeLessThan(180 * 1024);

  // For people without an account: on the front page, where they lie inside a page with a design of its own
  const demo = await (
    await page.context().browser()!.newContext({ locale: 'ja-JP', viewport: page.viewportSize() })
  ).newPage();
  await demo.goto(new URL('/', page.url()).href);
  await demo.locator('.home-index').scrollIntoViewIfNeeded();
  const titles = demo.locator('.home-index .site-hero__heading');
  await expect(titles).toHaveCount(8);
  for (let i = 0; i < 8; i++) {
    const size = await titles.nth(i).evaluate((el) => {
      document.querySelector('[data-look]')?.removeAttribute('data-look');
      el.setAttribute('data-look', '');
      return Number.parseFloat(getComputedStyle(el).fontSize);
    });
    expect(size).toBeGreaterThan(30);
    await expect.poll(() => facesOf(demo, '[data-look]')).not.toContain('device');
  }

  // And one of them as a whole site, also where it says that this is no real form
  const whole = watch(demo);
  await demo.goto(new URL('/templates/shop?page=contact', page.url()).href);
  await demo.evaluate(() => document.fonts.ready);
  await expect(demo.getByText('プレビューでは送信されません')).toBeVisible();
  expect(await facesOf(demo, '.site-root form')).not.toContain('device');
  expect(await facesOf(demo, '.site-root h1')).toEqual(['vx book-ja-600']);
  expect(whole.files('.woff')).toEqual([]);
  expect(whole.bytes()).toBeLessThan(120 * 1024);
  expect(whole.hosts()).toEqual([new URL(page.url()).host]);
  await demo.context().close();
});

test('the studio on the front page: the headline in its typeface with all letters, and in another one at once', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Phones see a picture of the editor');
  test.setTimeout(90_000);
  await ask3d(page);
  await page.goto('/ja');
  const stage = page.locator('.home-stage');
  await expect(stage).toHaveAttribute('data-live', '', { timeout: 30_000 });
  const first = '.home-stage__first h1';
  // Here a small file with nothing but the letters of the headlines is enough
  expect(await facesOf(page, first)).toEqual(['Voxigon Headline']);

  await page
    .getByRole('link', { name: textsOf('ja').stage.openEditor })
    .first()
    .click();
  await expect(stage).toHaveAttribute('data-at', 'open', { timeout: 15_000 });
  const studio = new Studio(page);
  await studio.ready();
  expect(await facesOf(page, `${canvas} h1`)).toEqual(['vx geo-ja-700']);
  await studio.preview.locator('h1').dblclick();
  await page.getByTestId('inline-editor').fill('薔薇の看板 Workshop');
  await page.keyboard.press('Enter');
  await expect(studio.preview.locator('h1')).toHaveText('薔薇の看板 Workshop');
  await expect.poll(() => facesOf(page, `${canvas} h1`)).toEqual(['vx geo-ja-700']);

  const design = await studio.open('デザイン');
  const choose = async (field: string, name: string) => {
    await design.getByRole('button', { name: new RegExp(`^${field}`) }).click();
    await page.getByRole('option', { name }).click();
    await page.keyboard.press('Escape');
  };
  const mincho = ['vx classic-ja-700', 'vx classic-la-700'];
  await choose('見出しの書体', '端正な明朝');
  await expect.poll(() => facesOf(page, `${canvas} h1`)).toEqual(mincho);
  const text = '.site-hero__sub';
  expect(await facesOf(page, `${canvas} ${text}`)).not.toContain('vx plain-ja-400');
  await choose('本文の書体', 'くせのないゴシック');
  await expect.poll(() => facesOf(page, `${canvas} ${text}`)).toContain('vx plain-ja-400');

  // Going up again shows the page as it is now
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(stage).toHaveAttribute('data-at', 'first', { timeout: 15_000 });
  await expect.poll(() => facesOf(page, first)).toEqual(mincho);
  await expect.poll(() => facesOf(page, `.home-stage__first ${text}`)).toContain('vx plain-ja-400');
});
