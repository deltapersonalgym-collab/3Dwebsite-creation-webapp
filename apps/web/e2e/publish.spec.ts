import { createPage, createScene, newId, sourceHash } from '@mirai/site-schema';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Cookie,
  type Page,
} from '@playwright/test';
import sharp from 'sharp';
import { LANG_NAMES, SITE_STRINGS } from '../src/site-renderer/strings';
import { PNG_1x1 } from '../test/factories';
import { buildTestGlb } from '../test/glb';
import { FAKE_DNS_CONTROL_PORT } from './env';
import {
  adminCli,
  apiSignUp,
  expectNoHorizontalOverflow,
  loseAnswers,
  lostConnection,
  overlaps,
  SiteApi,
  uploadAsset,
  withE2eDb,
  withoutChip,
} from './helpers';
import { Studio } from './studio';

// M05 の実演（R05）：下書きと公開版が異なる状態での公開・作成中の中止・連打・前版への復元、
// 独自ドメインの所有確認（手元の DNS）と HTTPS（模擬の証明書）・主ドメインへの転送・付け替え、
// 許可したメールアドレスだけが確認コードで見られる限定共有を、通常のUIで操作する。
// 公開サイトは <サブドメイン>.sites.localhost と <名前>.localhost で開く（Chromium は *.localhost を手元に向ける）。

const FAKE_DNS = `http://127.0.0.1:${FAKE_DNS_CONTROL_PORT}`;

interface Fixture {
  cookies: Cookie[];
  org: { id: string; slug: string };
  modelId: string;
  posterId: string;
  xff: string;
}
let fx: Fixture;

test.beforeAll(async ({ playwright }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL!;
  // 登録は IP ごとに1時間10回まで。ほかの試験と枠を分けるため、別の送信元にする
  const xff = testInfo.project.name === 'desktop' ? '203.0.113.13' : '203.0.113.23';
  const request = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': xff },
  });
  const { org } = await apiSignUp(request, `公開確認（${testInfo.project.name}）`);
  const model = await uploadAsset(request, baseURL, org.id, {
    name: 'ring-light.glb',
    mimeType: 'model/gltf-binary',
    buffer: buildTestGlb({ animation: true }),
  });
  const poster = await uploadAsset(request, baseURL, org.id, {
    name: 'poster.png',
    mimeType: 'image/png',
    buffer: PNG_1x1,
  });
  fx = {
    cookies: (await request.storageState()).cookies,
    org,
    modelId: model.id,
    posterId: poster.id,
    xff,
  };
  await request.dispose();
});

async function login(context: BrowserContext) {
  await context.addCookies(fx.cookies);
}

const rand = () => Math.random().toString(36).slice(2, 8);
const project = () => (test.info().project.name === 'desktop' ? 'd' : 'm');

/** 製品ページ（回転する3D）を持つサイトを作り、トップの見出しを設定する */
async function productSite(page: Page, name: string, heading: string) {
  const site = await SiteApi.create(page.request, fx.org.id, name);
  const draft = await site.draft();
  const home = draft.document.pages[0]!;
  const prod = createPage({ title: 'リングライト R1', slug: 'r1', kind: 'product' });
  const company = createPage({ title: '会社概要', slug: 'company', kind: 'custom' });
  await site.edit([
    { op: 'add_page', page: prod },
    { op: 'add_page', page: company },
    {
      op: 'set_scene',
      pageId: prod.id,
      scene: {
        ...createScene('product_turntable', 'リングライト R1'),
        model: { asset: { assetId: fx.modelId }, animation: { autoplay: true } },
        fallbackImage: { assetId: fx.posterId },
      },
    },
  ]);
  await setHeading(site, home, heading);
  return { site, home };
}

async function setHeading(
  site: SiteApi,
  home: { id: string; sections: { id: string }[] },
  heading: string,
) {
  await site.edit([
    {
      op: 'update_section',
      pageId: home.id,
      sectionId: home.sections[0]!.id,
      changes: { props: { heading } },
    },
  ]);
}

interface Pub {
  id: string;
  number: number;
  status: string;
  live: boolean;
  kind: string;
  revisionNumber: number;
}

function publishApi(request: APIRequestContext, site: SiteApi) {
  const base = `/api/v1/orgs/${site.orgId}/sites/${site.siteId}`;
  return {
    post: (requestId: string, revisionId = site.head) =>
      request.post(`${base}/publications`, { data: { requestId, revisionId } }),
    list: async () =>
      (await (await request.get(`${base}/publications`)).json()) as {
        publications: Pub[];
        liveId: string | null;
      },
    /** 公開が終わるまで待つ */
    wait: async (id: string) => {
      let last: Pub | undefined;
      await expect
        .poll(
          async () => {
            last = (await (await request.get(`${base}/publications/${id}`)).json()).publication;
            return last!.status;
          },
          { timeout: 30_000 },
        )
        .toMatch(/^(succeeded|failed|cancelled)$/);
      return last!;
    },
  };
}

async function publishNow(request: APIRequestContext, site: SiteApi) {
  const api = publishApi(request, site);
  const res = await api.post(`e2e_${rand()}${rand()}`);
  expect(res.status(), await res.text()).toBe(202);
  const pub = await api.wait((await res.json()).publication.id);
  expect(pub.status).toBe('succeeded');
  return pub;
}

/** 公開サイトを Cookie のない別の閲覧者として開き、見出しが期待どおりになるまで待つ（ホスト名の対応は数秒覚えている） */
async function expectPublicHeading(visitor: Page, url: string, heading: string) {
  await expect
    .poll(
      async () => {
        await visitor.goto(url);
        return visitor.getByRole('heading', { level: 1 }).first().textContent();
      },
      { timeout: 15_000 },
    )
    .toBe(heading);
}

async function newVisitor(browser: Browser) {
  const ctx = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': fx.xff },
    locale: 'ja-JP',
  });
  await withoutChip(ctx);
  return { ctx, page: await ctx.newPage() };
}

const notice = (page: Page) => page.locator('.adm-alert--ok[role="status"]');
const publishButton = (page: Page) => page.getByRole('button', { name: '公開する', exact: true });

test('公開・作成中の中止・連打・前版への復元：中断しても配信中の公開版は変わらない（R05）', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  await login(page.context());
  const { site, home } = await productSite(page, `公開の確認 ${project()}`, 'はじめての公開');
  const api = publishApi(page.request, site);
  const studio = `/app/${fx.org.slug}/sites/${site.siteId}`;

  // スタジオから公開画面へ
  await page.goto(studio);
  await page.getByRole('link', { name: '公開', exact: true }).click();
  await page.waitForURL(`**${studio}/publish`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`公開の確認 ${project()}`);
  await expect(page.getByRole('link', { name: '公開', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByTestId('live-status')).toHaveText('まだ公開していません');

  // 1回目の公開（作成中の表示を経て配信される）
  await publishButton(page).click();
  await expect(page.getByTestId('publish-progress')).toBeVisible();
  await expect(notice(page)).toHaveText('公開 #1を配信しました', { timeout: 30_000 });
  await expect(page.getByTestId('live-status')).toContainText('配信中：公開 #1');
  const publicUrl = (await page.getByTestId('public-url').getAttribute('href'))!;
  expect(publicUrl).toMatch(/^http:\/\/[a-z0-9-]+\.sites\.localhost:\d+\/$/);
  if (test.info().project.name === 'mobile-390') await expectNoHorizontalOverflow(page);

  // 公開サイト：静的HTML（JSなしでも本文がある）・公開版の識別・正規URL・3Dの読み込み
  const { ctx, page: visitor } = await newVisitor(browser);
  const res = (await visitor.goto(publicUrl))!;
  expect(res.status()).toBe(200);
  expect(res.headers()['x-voxigon-publication']).toBeTruthy();
  const html = await res.text();
  expect(html).toContain('はじめての公開');
  expect(html).toContain(`<link rel="canonical" href="${publicUrl}">`);
  await expect(visitor.getByRole('heading', { level: 1 }).first()).toHaveText('はじめての公開');
  await visitor.goto(`${publicUrl}r1`);
  // This browser has no graphics chip: the picture stays until the visitor asks for the 3D
  const scene = visitor.locator('.site-scene');
  await scene.getByRole('button', { name: '3Dで表示' }).click();
  await expect(scene).toHaveAttribute('data-scene-state', 'ready', { timeout: 20_000 });
  const missing = (await visitor.goto(`${publicUrl}no-such-page`))!;
  expect(missing.status()).toBe(404);
  const health = await visitor.goto(`${publicUrl}_m/health`);
  expect(await health!.json()).toMatchObject({ status: 'ok' });

  // 下書きを変えても、公開するまで公開ページは変わらない
  await setHeading(site, home, '第2版の見出し');
  await page.reload();
  await expect(page.getByText('公開するまで公開ページには反映されません')).toBeVisible();
  await expectPublicHeading(visitor, publicUrl, 'はじめての公開');

  // 連打・再送：同じ操作の識別子は1件の公開版にまとまり、処理中の別の公開は受け付けない
  const requestId = `e2e_dup_${rand()}${rand()}`;
  const [a, b] = await Promise.all([api.post(requestId), api.post(requestId)]);
  const ids = [(await a.json()).publication, (await b.json()).publication];
  expect(ids[0].id).toBe(ids[1].id);
  expect([a.status(), b.status()].sort()).toEqual([200, 202]);
  const busy = await api.post(`e2e_other_${rand()}${rand()}`);
  expect(busy.status()).toBe(409);
  expect((await busy.json()).error.code).toBe('publish_busy');
  expect((await api.wait(ids[0].id)).status).toBe('succeeded');
  await expectPublicHeading(visitor, publicUrl, '第2版の見出し');

  // 作成中に中止する：配信中の公開版（#2）はそのまま
  await setHeading(site, home, '3回目の見出し');
  await page.reload();
  await publishButton(page).click();
  await expect(page.getByTestId('publish-progress')).toContainText('公開 #3');
  await page.getByRole('button', { name: '中止する' }).click();
  await expect(notice(page)).toContainText('公開 #3を中止しました');
  await expect(page.getByTestId('publication-3')).toContainText('中止');
  await expect(page.getByTestId('live-status')).toContainText('配信中：公開 #2');
  await expectPublicHeading(visitor, publicUrl, '第2版の見出し');

  // 1つ前の公開版に戻す（確認ダイアログを経て、すぐに切り替わる）
  await page.getByRole('button', { name: '1つ前の公開版に戻す' }).click();
  const goBack = page.getByRole('dialog', { name: '公開 #1の内容に戻しますか？' });
  await goBack.getByRole('button', { name: '戻す', exact: true }).click();
  await expect(notice(page)).toHaveText('公開 #1の内容に戻しました');
  await expect(page.getByTestId('live-status')).toContainText('配信中：公開 #4');
  await expect(page.getByTestId('live-status')).toContainText('公開 #1を復元');
  await expectPublicHeading(visitor, publicUrl, 'はじめての公開');

  // 再試行：中止した内容を改めて公開する。配信中の公開版は常に1つ
  await publishButton(page).click();
  await expect(notice(page)).toHaveText('公開 #5を配信しました', { timeout: 30_000 });
  await expectPublicHeading(visitor, publicUrl, '3回目の見出し');
  const { publications, liveId } = await api.list();
  expect(publications.map((p) => [p.number, p.kind, p.status])).toEqual([
    [5, 'publish', 'succeeded'],
    [4, 'restore', 'succeeded'],
    [3, 'publish', 'cancelled'],
    [2, 'publish', 'succeeded'],
    [1, 'publish', 'succeeded'],
  ]);
  expect(publications.filter((p) => p.live).map((p) => p.number)).toEqual([5]);
  expect(liveId).toBe(publications[0]!.id);

  // 管理画面のホスト名からは配信用の内部パスを開けない
  const internal = await page.request.get(`/site-host/${new URL(publicUrl).host}/`);
  expect(internal.status()).toBe(404);
  await ctx.close();
});

/** The color in the middle of the picture that a link in the head of the page leads to. */
const iconOf = (visitor: Page, rel: 'icon' | 'apple-touch-icon') =>
  visitor.evaluate(async (rel) => {
    const link = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)!;
    const picture = new Image();
    picture.src = link.href;
    await picture.decode();
    const canvas = Object.assign(document.createElement('canvas'), {
      width: picture.width,
      height: picture.height,
    });
    const pen = canvas.getContext('2d')!;
    pen.drawImage(picture, 0, 0);
    const half = Math.floor(picture.width / 2);
    return { size: picture.width, color: [...pen.getImageData(half, half, 1, 1).data] };
  }, rel);

test('on a slow line the page still learns that a publication is out', async ({ page }) => {
  test.setTimeout(90_000);
  await login(page.context());
  const site = await SiteApi.create(page.request, fx.org.id, `遅い回線 ${project()}`);
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}/publish`);
  await expect(publishButton(page)).toBeEnabled();
  // Every answer takes longer than the page waits between two questions
  await page.route('**/publications', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    await new Promise((done) => setTimeout(done, 1800));
    await route.fulfill({ response });
  });
  await publishButton(page).click();
  await expect(notice(page)).toHaveText('公開 #1を配信しました', { timeout: 40_000 });
  await expect(page.getByTestId('public-url')).toBeVisible();
});

test('an answer that got lost neither repeats a publication nor swallows the next one', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await login(page.context());
  const { site, home } = await productSite(page, `途切れた返事 ${project()}`, 'はじめの見出し');
  const api = publishApi(page.request, site);
  const lose = await loseAnswers(page, '**/publications');
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}/publish`);
  lose(1);
  await publishButton(page).click();
  await expect(lostConnection(page)).toBeVisible();
  const [first] = (await api.list()).publications;
  await api.wait(first!.id);

  // Pressed again: the same revision is already out
  await publishButton(page).click();
  await expect(page.getByTestId('public-url')).toBeVisible();
  expect((await api.list()).publications).toHaveLength(1);

  // Edited in another window since then: the page has to say so, and then publishes what is new
  await setHeading(site, home, '直した見出し');
  await publishButton(page).click();
  await expect(page.locator('.adm-alert--error')).toContainText('下書きが更新されています');
  await publishButton(page).click();
  await expect(notice(page)).toHaveText('公開 #2を配信しました', { timeout: 30_000 });
});

test('the badge of the Free plan leaves the buttons of the 3D to the visitors', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const { ctx, page: visitor } = await newVisitor(browser);
  // One 3D fills the first screen, the other one stays behind the whole page. Free has room for one site
  for (const template of ['showroom', 'app']) {
    const { org } = await apiSignUp(page.request, `無料の${template}`, { plan: 'free' });
    const site = await SiteApi.create(page.request, org.id, template, { template });
    await publishNow(page.request, site);
    await page.goto(`/app/${org.slug}/sites/${site.siteId}/publish`);
    const url = (await page.getByTestId('public-url').getAttribute('href'))!;
    await expect.poll(async () => (await visitor.goto(url))!.status()).toBe(200);
    const scene = visitor.locator('.site-scene').first();
    const free = async (name: string) => {
      const button = scene.getByRole('button', { name });
      await expect(button).toBeVisible({ timeout: 20_000 });
      await expect(visitor.getByRole('link', { name: 'Made with voxigon' })).toBeVisible();
      const met = await overlaps(visitor.locator('body'), '.vx-made', '.site-scene__button');
      expect([template, name, met]).toEqual([template, name, []]);
      return button;
    };
    // Playwright refuses to click what something else covers
    await (await free(SITE_STRINGS.ja.scene.start)).click();
    await expect(scene).toHaveAttribute('data-scene-state', 'ready', { timeout: 20_000 });
    if (template !== 'showroom') continue;
    await (await free(SITE_STRINGS.ja.scene.pause)).click();
    // Things are small on phones: a name stands above its point there, or it would cover what it names
    const below = await scene
      .locator('.site-scene__hotspots[data-overlay="on"] li')
      .evaluateAll((names) =>
        names.map((name) => {
          const { bottom, height } = name.getBoundingClientRect();
          const { top } = name.parentElement!.getBoundingClientRect();
          return (bottom - top - parseFloat((name as HTMLElement).style.top)) / height;
        }),
      );
    expect(below).toHaveLength(3);
    for (const part of below) expect(part).toBeCloseTo(project() === 'd' ? 0.5 : 0, 1);
  }
  await ctx.close();
});

test('the 3D of a published page asks for all of its files at once', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await login(page.context());
  const site = await SiteApi.create(page.request, fx.org.id, `一度に読む ${rand()}`);
  const model = { asset: { assetId: fx.modelId } };
  const laptop = {
    id: newId('object'),
    source: { kind: 'catalog', key: 'laptop' },
    position: [1, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
  const scenes = {
    model: { ...createScene('product_turntable', 'リングライト'), model },
    room: { ...createScene('spatial_exhibit', '展示'), model, objects: [laptop] },
    // Nothing of its own: a still life
    empty: createScene('scroll_explainer', '仕組み'),
  };
  for (const [slug, scene] of Object.entries(scenes)) {
    const added = createPage({ title: slug, slug, kind: 'product' });
    // With a picture in place the 3D waits for the button here
    const fallbackImage = { assetId: fx.posterId };
    await site.edit([
      { op: 'add_page', page: added },
      { op: 'set_scene', pageId: added.id, scene: { ...scene, fallbackImage } },
    ]);
  }
  await publishNow(page.request, site);
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}/publish`);
  const url = (await page.getByTestId('public-url').getAttribute('href'))!;
  for (const slug of Object.keys(scenes)) {
    const { ctx, page: visitor } = await newVisitor(browser);
    const open = async () => (await visitor.goto(new URL(slug, url).href))!.status();
    await expect.poll(open).toBe(200);
    const start = visitor.getByRole('button', { name: SITE_STRINGS.ja.scene.start });
    await expect(start).toBeVisible();
    const named = await visitor
      .locator('script[data-scene-files]')
      .getAttribute('data-scene-files');
    const props = await visitor.locator('script[data-voxigon-island-props]').textContent();
    const { modelUrl } = JSON.parse(props!) as { modelUrl: string | null };
    const wanted = [...named!.split(' '), ...(modelUrl ? [modelUrl] : [])].sort();
    // No file arrives before the last one was asked for
    const asked: string[] = [];
    let answer = () => {};
    const complete = new Promise<void>((ok) => (answer = ok));
    await visitor.route(/\/_m\/(r\/chunks|a)\/.+\.(js|glb)$/, async (route) => {
      asked.push(new URL(route.request().url()).pathname);
      if (wanted.every((file) => asked.includes(file))) answer();
      await complete;
      await route.continue();
    });
    await start.click();
    const scene = visitor.locator('.site-scene').first();
    await expect(scene, `${slug}: ${asked}`).toHaveAttribute('data-scene-state', 'ready', {
      timeout: 20_000,
    });
    // Nothing that the page had not named
    expect([slug, [...new Set(asked)].sort()]).toEqual([slug, wanted]);
    await ctx.close();

    // And nothing twice. WebKit works without its cache while a test holds files up: here nobody does
    const { ctx: free, page: reader } = await newVisitor(browser);
    const loaded: string[] = [];
    reader.on('request', (r) => {
      const { pathname } = new URL(r.url());
      if (wanted.includes(pathname)) loaded.push(pathname);
    });
    await reader.goto(new URL(slug, url).href);
    await reader.getByRole('button', { name: SITE_STRINGS.ja.scene.start }).click();
    await expect(reader.locator('.site-scene').first()).toHaveAttribute(
      'data-scene-state',
      'ready',
      { timeout: 20_000 },
    );
    expect([slug, loaded.sort()]).toEqual([slug, wanted]);
    await free.close();
  }
});

test('the 3D of a published page can be asked for again after a file did not arrive', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await login(page.context());
  const site = await SiteApi.create(page.request, fx.org.id, `もう一度 ${rand()}`);
  const added = createPage({ title: 'r1', slug: 'r1', kind: 'product' });
  const scene = createScene('product_turntable', 'リングライト');
  await site.edit([
    { op: 'add_page', page: added },
    {
      op: 'set_scene',
      pageId: added.id,
      scene: { ...scene, fallbackImage: { assetId: fx.posterId } },
    },
  ]);
  await publishNow(page.request, site);
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}/publish`);
  const url = new URL('r1', (await page.getByTestId('public-url').getAttribute('href'))!).href;
  const { ctx, page: visitor } = await newVisitor(browser);
  await expect.poll(async () => (await visitor.goto(url))!.status()).toBe(200);

  const S = SITE_STRINGS.ja.scene;
  const chunks = /\/_m\/r\/chunks\/.+\.js$/;
  const block = visitor.locator('.site-scene').first();
  const button = block.locator('.site-scene__button--start');
  await expect(button).toHaveText(S.start);
  // The connection breaks after the press. The keyboard and the button stay, and it is said what happened
  let answer = () => {};
  const broken = new Promise<void>((ok) => (answer = ok));
  await visitor.route(chunks, async (route) => {
    await broken;
    await route.abort();
  });
  await button.focus();
  await visitor.keyboard.press('Enter');
  await expect(block.getByText(S.loading)).toBeAttached();
  await expect(button).toBeFocused();
  answer();
  await expect(button).toHaveText(S.again);
  await expect(button).toBeFocused();
  await expect(block.getByText(S.failed)).toBeAttached();
  await expect(block.locator('.site-scene__poster img')).toBeVisible();

  // Chromium keeps a module that failed until the page is loaded anew. The 3D then starts by itself
  await visitor.unroute(chunks);
  const again = visitor.waitForEvent('load');
  await visitor.keyboard.press('Enter');
  await again;
  await expect(block).toHaveAttribute('data-scene-state', 'ready', { timeout: 20_000 });
  await expect(block.locator('.site-scene__stage')).toBeFocused();
  await expect(button).toHaveCount(0);
  await ctx.close();

  // The same for the scripts of the page itself: Safari must not remember that they were lost
  const { ctx: late, page: reader } = await newVisitor(browser);
  await reader.route(chunks, (route) => route.abort());
  await reader.goto(url);
  await reader.unroute(chunks);
  await reader.reload();
  await expect(reader.locator('.site-scene__button--start').first()).toHaveText(S.start);
  await late.close();
});

test('サイトのアイコン：はじめは名前の頭文字で、選んだ画像に替わり、公開したページのタブに出る', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await login(page.context());
  const site = await SiteApi.create(page.request, fx.org.id, `一番館 ${project()}`);
  const studio = new Studio(page);
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  const panel = await studio.open('デザイン');
  const field = panel.getByRole('button', { name: /^サイトのアイコン:/ });
  const tabs = panel.getByRole('img', { name: 'タブでの見え方' });
  await expect(field).toHaveAccessibleName('サイトのアイコン: 自動');
  await expect(tabs).toContainText(`一番館 ${project()}`);
  await expect(tabs.locator('.vx-siteicon').first()).toHaveText('一');

  await site.draft();
  await publishNow(page.request, site);
  const settings = await page.request.get(
    `/api/v1/orgs/${fx.org.id}/sites/${site.siteId}/publish-settings`,
  );
  const { ctx, page: visitor } = await newVisitor(browser);
  const failed: string[] = [];
  visitor.on('response', (r) => void (r.status() >= 400 && failed.push(r.url())));
  await visitor.goto((await settings.json()).subdomainUrl);
  // The stroke of 一 goes through the middle
  expect(await iconOf(visitor, 'icon')).toEqual({ size: 96, color: [255, 255, 255, 255] });
  expect((await iconOf(visitor, 'apple-touch-icon')).size).toBe(180);

  // A picture of the owner
  await field.click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page
      .getByRole('dialog', { name: 'サイトのアイコン' })
      .getByRole('button', { name: 'ファイルを追加' })
      .click(),
  ]);
  const red = { r: 208, g: 16, b: 32 };
  const buffer = await sharp({ create: { width: 256, height: 256, channels: 3, background: red } })
    .png()
    .toBuffer();
  await chooser.setFiles({ name: 'mark.png', mimeType: 'image/png', buffer });
  await expect(field).toHaveAccessibleName('サイトのアイコン: mark.png');
  await studio.saved();
  await expect(tabs.locator('img')).toHaveCount(2);
  await expect
    .poll(() =>
      tabs
        .locator('img')
        .first()
        .evaluate((i: HTMLImageElement) => i.naturalWidth),
    )
    .toBeGreaterThan(0);

  await site.draft();
  await publishNow(page.request, site);
  await expect
    .poll(async () => {
      await visitor.reload();
      return (await iconOf(visitor, 'icon')).color;
    })
    .toEqual([208, 16, 32, 255]);
  expect(failed).toEqual([]);

  // Taken away, the letter is back
  await panel.getByRole('button', { name: 'サイトのアイコンを外す' }).click();
  await expect(field).toHaveAccessibleName('サイトのアイコン: 自動');
  await expect(tabs.locator('.vx-siteicon').first()).toHaveText('一');
  await studio.saved();
  await ctx.close();
});

test('独自ドメイン：DNSで所有を確認し、HTTPS（模擬の証明書）で配信・主ドメインへ転送・別サイトへ付け替え（R05）', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  await login(page.context());
  const a = await productSite(page, `ドメインA ${project()}`, 'サイトAの見出し');
  const b = await productSite(page, `ドメインB ${project()}`, 'サイトBの見出し');
  await publishNow(page.request, a.site);
  await publishNow(page.request, b.site);
  // The operator has stopped a third one, which gets no domain
  const stopped = await SiteApi.create(page.request, fx.org.id, `ドメインC ${project()}`);
  adminCli(['site', 'stop', stopped.siteId, '他社になりすましたログイン画面があるため']);

  await page.goto(`/app/${fx.org.slug}/sites/${a.site.siteId}/publish`);
  const subdomainUrl = (await page.getByTestId('public-url').getAttribute('href'))!;
  await expect(page.getByText('この環境の証明書は模擬です')).toBeVisible();

  const host = `shop-${project()}-${rand()}.localhost`;
  const port = new URL(subdomainUrl).port;
  const customUrl = `http://${host}:${port}/`;
  await page.getByLabel('追加するドメイン').fill(host);
  await page.getByRole('button', { name: 'ドメインを追加' }).click();
  const card = page.getByTestId(`domain-${host}`);
  await expect(card).toContainText('所有の確認待ち');
  const txt = (await card.getByTestId('txt-value').textContent())!;
  expect(txt).toMatch(/^voxigon-verify-[0-9a-f]{32}$/);
  await expect(card).toContainText(`_voxigon-verify.${host}`);
  if (test.info().project.name === 'mobile-390') await expectNoHorizontalOverflow(page);

  // DNS に TXT がないうちは確認できない
  await card.getByRole('button', { name: '所有を確認' }).click();
  await expect(page.locator('.adm-alert--error[role="alert"]')).toContainText(
    '所有を確認できませんでした',
  );
  await expect(card).toContainText('所有の確認待ち');

  // TXT を設定すると確認でき、証明書の発行を経て HTTPS 配信になる（最初の配信ドメインは主ドメイン）
  const dns = await fetch(`${FAKE_DNS}/records`, {
    method: 'POST',
    body: JSON.stringify({ name: `_voxigon-verify.${host}`, type: 'TXT', values: [txt] }),
  });
  expect(dns.ok).toBe(true);
  await card.getByRole('button', { name: '所有を確認' }).click();
  await expect(notice(page)).toContainText('所有を確認しました');
  await expect(card).toContainText('配信中（HTTPS）', { timeout: 30_000 });
  await expect(card).toContainText('主ドメイン');
  await expect(card).toContainText('模擬の証明書');
  await expect(page.getByTestId('public-url')).toHaveAttribute('href', customUrl);

  // 独自ドメインで表示され、サブドメインは主ドメインへ転送される
  const { ctx, page: visitor } = await newVisitor(browser);
  await expectPublicHeading(visitor, customUrl, 'サイトAの見出し');
  expect(await visitor.locator('link[rel="canonical"]').getAttribute('href')).toBe(customUrl);
  await expect
    .poll(
      async () => {
        await visitor.goto(`${subdomainUrl}company`);
        return visitor.url();
      },
      { timeout: 15_000 },
    )
    .toBe(`${customUrl}company`);

  // 別のサイトへ付け替えると、そのサイトの内容を配信する（確認・証明書は引き継ぐ）
  await card.getByRole('button', { name: '付け替える' }).click();
  const move = page.getByRole('dialog', { name: `${host}を別のサイトへ付け替える` });
  const targets = move.getByLabel(`${host}の付け替え先`);
  await expect(targets).not.toContainText(`ドメインC ${project()}`);
  await targets.selectOption({ label: `ドメインB ${project()}` });
  await move.getByRole('button', { name: '付け替える' }).click();
  await expect(notice(page)).toContainText('へ付け替えました');
  await expect(card).toHaveCount(0);
  await expectPublicHeading(visitor, customUrl, 'サイトBの見出し');
  // サイトAのサブドメインは転送されず、サイトAを配信する
  await expect
    .poll(
      async () => {
        await visitor.goto(subdomainUrl);
        return visitor.url();
      },
      { timeout: 15_000 },
    )
    .toBe(subdomainUrl);
  await expect(visitor.getByRole('heading', { level: 1 }).first()).toHaveText('サイトAの見出し');

  // 付け替え先では HTTPS 配信・主ドメインのまま
  await page.goto(`/app/${fx.org.slug}/sites/${b.site.siteId}/publish`);
  const moved = page.getByTestId(`domain-${host}`);
  await expect(moved).toContainText('配信中（HTTPS）');
  await expect(moved).toContainText('主ドメイン');

  // 外すとすぐに配信しなくなる
  await moved.getByRole('button', { name: '外す' }).click();
  const remove = page.getByRole('dialog', { name: `${host}を外しますか？` });
  await remove.getByRole('button', { name: '外す', exact: true }).click();
  await expect(notice(page)).toContainText(`${host}を外しました`);
  await expect
    .poll(async () => (await visitor.goto(customUrl))!.status(), { timeout: 15_000 })
    .toBe(404);
  await ctx.close();
});

test('when the main domain is removed or moved, the question names the one that takes its place', async ({
  page,
  browser,
}) => {
  await login(page.context());
  const a = await productSite(page, `ドメインC ${project()}`, 'サイトCの見出し');
  const b = await SiteApi.create(page.request, fx.org.id, `ドメインD ${project()}`);
  await publishNow(page.request, a.site);
  const [first, second, third] = ['one', 'two', 'three'].map(
    (n) => `${n}-${project()}-${rand()}.localhost`,
  ) as [string, string, string];
  await withE2eDb(async (c) => {
    for (const [i, hostname] of [first, second, third].entries())
      await c.query(
        `insert into site_domains (org_id, site_id, hostname, verification_token, status, cert_status, is_primary, created_at)
         values ($1, $2, $3, $4, 'active', 'issued', $5, now() - make_interval(mins => $6))`,
        [fx.org.id, a.site.siteId, hostname, `voxigon-verify-${hostname}`, i === 0, 10 - i],
      );
  });
  await page.goto(`/app/${fx.org.slug}/sites/${a.site.siteId}/publish`);
  const card = (host: string) => page.getByTestId(`domain-${host}`);
  await expect(card(first)).toContainText('主ドメイン');

  await card(first).getByRole('button', { name: '外す', exact: true }).click();
  const remove = page.getByRole('dialog', { name: `${first}を外しますか？` });
  await expect(remove).toContainText(`主ドメインは${second}に変わります。`);
  await remove.getByRole('button', { name: '外す', exact: true }).click();
  await expect(notice(page)).toContainText(
    `${first}を外しました。主ドメインは${second}に変わりました。`,
  );
  await expect(card(first)).toHaveCount(0);
  await expect(card(second).getByRole('button', { name: '主ドメインを解除' })).toBeVisible();

  await card(second).getByRole('button', { name: '付け替える' }).click();
  const move = page.getByRole('dialog', { name: `${second}を別のサイトへ付け替える` });
  await expect(move).toContainText(`主ドメインは${third}に変わります。`);
  await move.getByLabel(`${second}の付け替え先`).selectOption(b.siteId);
  await move.getByRole('button', { name: '付け替える' }).click();
  await expect(notice(page)).toContainText(`主ドメインは${third}に変わりました。`);
  const port = new URL(page.url()).port;
  await expect(page.getByTestId('public-url')).toHaveAttribute('href', `http://${third}:${port}/`);
  const { ctx, page: visitor } = await newVisitor(browser);
  await expectPublicHeading(visitor, `http://${third}:${port}/`, 'サイトCの見出し');
  await ctx.close();
});

test('限定共有：許可したメールアドレスだけが確認コードで下書きを見られ、取り消すと見られない（R05）', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await login(page.context());
  const { site, home } = await productSite(page, `共有の確認 ${project()}`, '共有する下書き');
  await site.edit([
    { op: 'update_meta', changes: { languages: [{ lang: 'ko', publish: false }] } },
    {
      op: 'set_translations',
      lang: 'ko',
      entries: {
        [`section:${home.sections[0]!.id}.props.heading`]: {
          v: '공유하는 초안',
          s: 'draft',
          h: sourceHash('共有する下書き'),
        },
      },
    },
  ]);
  const client = `client-${project()}-${rand()}@example.com`;

  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}/publish`);
  const section = page.getByRole('region', { name: '限定共有' });
  await section.getByRole('button', { name: '共有リンクを作成' }).click();
  const create = page.getByRole('dialog', { name: '共有リンクを作成', exact: true });
  await create.getByLabel('共有の名前').fill('A社様 確認用');
  await create.getByLabel('閲覧を許可するメールアドレス（改行・カンマ区切り）').fill(client);
  await create.getByRole('button', { name: '作成する' }).click();
  const created = page.getByRole('dialog', { name: '共有リンクを作成しました' });
  const shareUrl = (await created.getByTestId('share-url').textContent())!;
  expect(shareUrl).toMatch(/\/share\/[A-Za-z0-9_-]+$/);
  await created.getByRole('button', { name: '閉じる' }).click();
  await expect(section.getByRole('list', { name: '限定共有の一覧' })).toContainText(client);

  // 共有の後で下書きを変えても、版を固定した共有には出ない
  await setHeading(site, home, '共有後の編集');

  const { ctx, page: visitor } = await newVisitor(browser);
  await visitor.goto(shareUrl);
  await expect(visitor.getByRole('heading', { name: '限定公開のプレビュー' })).toBeVisible();
  await expect(visitor.getByText('共有する下書き')).toHaveCount(0);
  const robots = await visitor.locator('meta[name="robots"]').getAttribute('content');
  expect(robots).toContain('noindex');

  // 許可されていないアドレス：応答は同じだがコードは送られない
  const stranger = `stranger-${rand()}@example.com`;
  await visitor.getByLabel('メールアドレス').fill(stranger);
  await visitor.getByRole('button', { name: '確認コードを送る' }).click();
  await expect(visitor.getByRole('status')).toContainText('確認コードを送りました');
  expect(await lastCode(stranger)).toBeNull();

  // 許可されたアドレス：間違ったコードは通らず、正しいコードで閲覧できる
  await visitor.getByRole('button', { name: 'メールアドレスを入力し直す' }).click();
  await visitor.getByLabel('メールアドレス').fill(client.toUpperCase());
  await visitor.getByRole('button', { name: '確認コードを送る' }).click();
  await expect(visitor.getByRole('status')).toContainText('確認コードを送りました');
  const code = (await lastCode(client))!;
  expect(code).toMatch(/^\d{6}$/);
  await visitor.getByLabel('確認コード（6桁）').fill(code === '000000' ? '111111' : '000000');
  await visitor.getByRole('button', { name: 'プレビューを開く' }).click();
  await expect(visitor.locator('.adm-alert--error[role="alert"]')).toBeVisible();
  await visitor.getByLabel('確認コード（6桁）').fill(code);
  await visitor.getByRole('button', { name: 'プレビューを開く' }).click();
  await expect(visitor.locator('.draft-bar')).toContainText('限定公開のプレビュー（A社様 確認用');
  await expect(visitor.getByRole('heading', { level: 1 }).first()).toHaveText('共有する下書き');
  await visitor.reload();
  await expect(visitor.getByRole('heading', { level: 1 }).first()).toHaveText('共有する下書き');

  // A translation can be read here before it is public, and the links of the page stay in its language
  const inLanguage = (nav: string, name: string) =>
    visitor.getByRole('navigation', { name: nav }).getByRole('link', { name });
  await inLanguage(SITE_STRINGS.ja.langNav, LANG_NAMES.ko).click();
  await expect(visitor.getByRole('heading', { level: 1 }).first()).toHaveText('공유하는 초안');
  await expect(visitor.locator('.site-root')).toHaveAttribute('lang', 'ko');
  await visitor.getByRole('banner').getByRole('link').first().click();
  await expect(visitor).toHaveURL(`${shareUrl}?lang=ko`);
  await inLanguage(SITE_STRINGS.ko.langNav, LANG_NAMES.ja).click();
  await expect(visitor.getByRole('heading', { level: 1 }).first()).toHaveText('共有する下書き');
  await expect(visitor).toHaveURL(shareUrl);

  // 組織のメンバーはコードなしで見られる
  const member = await page.context().newPage();
  await member.goto(shareUrl);
  await expect(member.getByRole('heading', { level: 1 }).first()).toHaveText('共有する下書き');
  await member.close();

  // 取り消すと、許可を得た閲覧者も見られない
  await section.getByRole('button', { name: '取り消す' }).click();
  await page
    .getByRole('dialog', { name: '「A社様 確認用」の共有を取り消しますか？' })
    .getByRole('button', { name: '共有を取り消す' })
    .click();
  await expect(notice(page)).toHaveText('共有を取り消しました');
  await expect(section.getByRole('list', { name: '限定共有の一覧' })).toContainText('取り消し済み');
  const gone = (await visitor.goto(shareUrl))!;
  expect(gone.status()).toBe(404);
  await expect(visitor.getByRole('heading', { name: 'このリンクは開けません' })).toBeVisible();
  await expect(visitor.getByText('共有する下書き')).toHaveCount(0);
  await ctx.close();
});

async function lastCode(email: string): Promise<string | null> {
  return withE2eDb(async (c) => {
    const r = await c.query<{ body_text: string }>(
      `select body_text from email_outbox where to_address = $1 and kind = 'share_code'
       order by created_at desc limit 1`,
      [email.toLowerCase()],
    );
    const m = r.rows[0] ? /^(\d{6})$/m.exec(r.rows[0].body_text) : null;
    return m ? m[1]! : null;
  });
}
