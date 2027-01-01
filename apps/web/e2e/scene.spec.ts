import {
  CURRENT_SCHEMA_VERSION,
  createPage,
  createScene,
  type Page as SitePageDef,
} from '@mirai/site-schema';
import { expect, test, type BrowserContext, type Cookie, type Page } from '@playwright/test';
import { SITE_STRINGS } from '../src/site-renderer/strings';
import { buildTestGlb } from '../test/glb';
import { PNG_1x1 } from '../test/factories';
import { Studio, write } from './studio';
import {
  apiSignUp,
  ask3d,
  expectNoHorizontalOverflow,
  expectUsable,
  layoutShift,
  replaceAsset,
  SiteApi,
  trackLayoutShift,
  uploadAsset,
  withE2eDb,
} from './helpers';

// M03 の実演：3系統の演出を実ブラウザで操作し、スマホ（幅390px）・静止表示（動きを減らす・WebGL無効）でも
// 情報とCTAを利用できることを確認する。R04（GLB差し替え・キーボード）と R02（回転の半減・旧スキーマ）を含む。

interface Fixture {
  cookies: Cookie[];
  org: { id: string; slug: string };
  modelId: string;
  posterId: string;
}
let fx: Fixture;

test.beforeAll(async ({ playwright }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL!;
  // 登録は IP ごとに1時間10回まで。cms.spec と枠を分けるため、この試験の登録だけ別の送信元にする
  const request = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: {
      'x-forwarded-for': testInfo.project.name === 'desktop' ? '203.0.113.11' : '203.0.113.21',
    },
  });
  const { org } = await apiSignUp(request, `3D確認（${testInfo.project.name}）`);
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
  };
  await request.dispose();
});

async function login(context: BrowserContext) {
  await context.addCookies(fx.cookies);
  await ask3d(context);
}

/** 3系統のページを持つサイトを作る */
async function sceneSite(page: Page, name: string) {
  const site = await SiteApi.create(page.request, fx.org.id, name);
  const draft = await site.draft();
  const home = draft.document.pages[0]!;
  const prod = createPage({ title: 'リングライト R1', slug: 'r1', kind: 'product' });
  const expl = createPage({ title: '構造の解説', slug: 'how', kind: 'service' });
  const exh = createPage({ title: 'ショールーム', slug: 'showroom', kind: 'custom' });
  const exhibit = createScene('spatial_exhibit', 'ショールーム');
  exhibit.hotspots![1]!.target = { type: 'page', pageId: prod.id };
  await site.edit([
    { op: 'add_page', page: prod },
    { op: 'add_page', page: expl },
    { op: 'add_page', page: exh },
    {
      op: 'update_section',
      pageId: prod.id,
      sectionId: prod.sections[0]!.id,
      changes: {
        props: {
          subheading: '直径45cmのリング照明。調光・調色に対応します。',
          primaryCta: {
            label: '資料を請求',
            action: { type: 'email', address: 'info@example.com' },
          },
        },
      },
    },
    {
      op: 'set_scene',
      pageId: prod.id,
      scene: {
        ...createScene('product_turntable', 'リングライト R1'),
        model: { asset: { assetId: fx.modelId }, animation: { autoplay: true } },
        fallbackImage: { assetId: fx.posterId },
      },
    },
    { op: 'set_scene', pageId: expl.id, scene: createScene('scroll_explainer', '構造') },
    {
      op: 'add_section',
      pageId: expl.id,
      section: {
        id: 'sec_detail0001',
        type: 'cta',
        props: {
          heading: '詳しい資料',
          primary: {
            label: '資料を請求する',
            action: { type: 'email', address: 'info@example.com' },
          },
        },
      },
    },
    { op: 'set_scene', pageId: exh.id, scene: exhibit },
  ]);
  const base = `/preview/${fx.org.slug}/${site.siteId}`;
  return { site, base, home, prod, expl, exh };
}

const sceneEl = (page: Page) => page.locator('.site-scene');
/** スタジオのプレビュー内の3D（スマホ幅では編集欄の下にあるので、見える位置まで送ると読み込まれる） */
async function previewScene(page: Page) {
  const scene = page.getByTestId('preview').locator('.site-scene');
  await scene.scrollIntoViewIfNeeded();
  return scene;
}
const ready = (page: Page) =>
  expect(sceneEl(page)).toHaveAttribute('data-scene-state', 'ready', { timeout: 15_000 });

test('3系統の演出を操作でき、文字・CTAが重ならず横にはみ出さない', async ({
  page,
  context,
}, testInfo) => {
  await login(context);
  await trackLayoutShift(context);
  const { base } = await sceneSite(page, '3系統サイト');
  const narrow = testInfo.project.name === 'mobile-390';

  // 商品回転：GLB（アニメーション付き）を読み込み、回転・アニメーション・キー操作・一時停止
  await page.goto(`${base}/r1`);
  await ready(page);
  const s = sceneEl(page);
  await expect(s).toHaveAttribute('data-using-model', 'true');
  await expect(s).toHaveAttribute('data-triangles', '12');
  await expect(s).toHaveAttribute('data-rotate-rpm', '6');
  await expect(s).toHaveAttribute('data-animation', 'spin');
  await expect(s).toHaveAttribute('data-narrow', String(narrow));
  const stage = page.getByRole('img', { name: 'リングライト R1の3D表示' });
  await stage.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await page.getByRole('button', { name: '動きを止める' }).click();
  await expect(s).toHaveAttribute('data-rotate-rpm', '0');
  await expect(s).toHaveAttribute('data-animation', '');
  await page.getByRole('button', { name: '動きを再開' }).click();
  await expect(s).toHaveAttribute('data-rotate-rpm', '6');
  // 見出しとCTAは HTML。PCは横並び。スマホは主役の3D→見出し→行動ボタンの順で、
  // ページを開いた最初の画面（844px）に見出しと行動ボタンまで入る（voxigon の構図、VX）
  const heading = page.getByRole('heading', { level: 1, name: 'リングライト R1' });
  const sceneBox = (await s.boundingBox())!;
  const headingBox = (await heading.boundingBox())!;
  if (narrow) {
    expect(sceneBox.y).toBeLessThan(headingBox.y);
    const top = await page.evaluate(() => window.scrollY);
    const cta = (await page.getByRole('link', { name: '資料を請求' }).first().boundingBox())!;
    expect(cta.y + top + cta.height).toBeLessThanOrEqual(844);
  } else expect(headingBox.x + headingBox.width).toBeLessThanOrEqual(sceneBox.x + 1);
  await expectUsable(page, page.getByRole('link', { name: '資料を請求' }));
  await expectNoHorizontalOverflow(page);
  // 3Dの読込（代替画像→canvas）でレイアウトがずれない（R11 の初期目標 CLS 0.1 以下）
  const cls = await layoutShift(page);
  testInfo.annotations.push({ type: 'CLS（商品回転）', description: cls.toFixed(4) });
  expect(cls).toBeLessThan(0.1);

  // スクロール解説：ボタン・キー・スクロールで段階が進む
  await page.goto(`${base}/how`);
  await ready(page);
  await expect(s).toHaveAttribute('data-step', '0');
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(s).toHaveAttribute('data-step', '1');
  await expect(page.getByText('2 / 3：側面')).toBeVisible();
  await page.getByRole('img', { name: '構造の3D表示' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(s).toHaveAttribute('data-step', '2');
  await page.getByRole('button', { name: '前へ' }).click();
  await expect(s).toHaveAttribute('data-step', '1');
  const stepItem = (i: number) =>
    page
      .locator('.site-scene__steps li')
      .nth(i)
      .evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await stepItem(2);
  await expect(s).toHaveAttribute('data-step', '2');
  await stepItem(0);
  await expect(s).toHaveAttribute('data-step', '0');
  await expectUsable(page, page.getByRole('link', { name: '資料を請求する' }));
  await expectNoHorizontalOverflow(page);

  // 空間展示：注目点（PCは3Dの上に重ねる、スマホは一覧）からページへ移動
  await page.goto(`${base}/showroom`);
  await ready(page);
  await expect(page.locator('.site-scene__hotspots')).toHaveAttribute(
    'data-overlay',
    narrow ? 'off' : 'on',
  );
  await expect(s).toHaveAttribute('data-rotate-rpm', '1.5');
  await expectNoHorizontalOverflow(page);
  // 周回中の注目点は動くので、止めてから選ぶ（キーでフォーカスした場合も周回は止まる）
  await page.getByRole('button', { name: '動きを止める' }).click();
  await expect(s).toHaveAttribute('data-rotate-rpm', '0');
  const spot = page.getByRole('link', { name: 'お問い合わせ' });
  await expectUsable(page, spot);
  // The other one leads nowhere, and does not look as if it did
  await expect(page.locator('span.site-scene__hotspot')).toHaveText('展示の見どころ');
  await expect(page.locator('span.site-scene__hotspot')).toHaveCSS('border-top-width', '0px');
  await spot.click();
  await expect(page).toHaveURL(new RegExp(`${base}/r1$`));
});

test('the 3D stands where it was put, on computers and on phones', async ({
  page,
  context,
}, testInfo) => {
  await login(context);
  const site = await SiteApi.create(page.request, fx.org.id, 'Placement');
  const narrow = testInfo.project.name === 'mobile-390';
  // The kind, its places in the document, and where a computer and a phone have it from the heading
  const cases = [
    ['product_turntable', 'split', 'backdrop', 'beside', 'behind'],
    ['product_turntable', 'banner', 'backdrop', 'above', 'behind'],
    ['product_turntable', 'backdrop', 'banner', 'behind', 'above'],
    ['spatial_exhibit', 'banner', 'backdrop', 'below', 'behind'],
    ['scroll_explainer', 'backdrop', 'backdrop', 'below', 'below'],
  ] as const;
  const pages = cases.map(([kind, desktop, mobile], i) => ({
    ...createPage({ title: `Place ${i + 1}`, slug: `place-${i + 1}`, kind: 'custom' }),
    scene: { ...createScene(kind, `Place ${i + 1}`), display: { desktop, mobile } },
  }));
  await site.edit(pages.map((p) => ({ op: 'add_page', page: p })));
  for (const [i, [kind, desktop, mobile, wide, phone]] of cases.entries()) {
    await page.goto(`/preview/${fx.org.slug}/${site.siteId}/place-${i + 1}`);
    await ready(page);
    const s = (await sceneEl(page).locator('.site-scene__viewport').boundingBox())!;
    const h = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
    const place =
      s.y + s.height <= h.y + 1
        ? 'above'
        : s.y >= h.y + h.height - 1
          ? 'below'
          : s.x >= h.x + h.width - 1
            ? 'beside'
            : 'behind';
    expect([kind, desktop, mobile, place]).toEqual([kind, desktop, mobile, narrow ? phone : wide]);
    await expectNoHorizontalOverflow(page);
  }
  // The last one explains: its words and buttons are there, and it goes on with the page
  await expect(page.getByRole('button', { name: '次へ' })).toBeVisible();
  const steps = page.locator('.site-scene__steps li');
  await expect(steps).toHaveCount(3);
  await steps.nth(2).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(sceneEl(page)).toHaveAttribute('data-step', '2');
});

test('the studio makes a scene of a template explain, and moves it for computers and phones', async ({
  page,
  context,
}) => {
  await login(context);
  const site = await SiteApi.create(page.request, fx.org.id, 'Template', { template: 'launch' });
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  const studio = new Studio(page);
  await studio.device('PC');
  const form = await studio.sceneForm();
  const { number } = (await site.draft()).revision;
  await form.getByLabel('PCでの置き方').selectOption({ label: '文章の横' });
  await studio.revision(number + 1);
  const home = (await site.draft()).document.pages[0] as unknown as SitePageDef;
  expect(home.scene!.display).toEqual({ desktop: 'split', mobile: 'banner' });
  const preview = page.getByTestId('preview');
  await expect(preview.locator('.site-split')).toHaveCount(1);

  await form.getByLabel('見せ方').selectOption({ label: 'スクロールで説明する' });
  await studio.revision(number + 2);
  await expect(preview.locator('.site-scene__steps li')).toHaveCount(3);
  await expect(form.getByLabel('PCでの置き方').locator('option')).toHaveText([
    '全幅で下に',
    'スクロール中は固定',
  ]);

  // A room has only the points that somebody puts into it, and only those with an aim look like one can press them
  await form.getByLabel('見せ方').selectOption({ label: '空間に並べる' });
  await studio.revision(number + 3);
  const spots = preview.locator('.site-scene__hotspot');
  await expect(spots).toHaveCount(0);
  await form.getByRole('button', { name: '注目点を追加' }).click();
  await studio.revision(number + 4);
  await expect(preview.locator('span.site-scene__hotspot')).toHaveCSS('border-top-width', '0px');
  await form.getByRole('switch', { name: '押したときの行き先' }).click();
  await studio.revision(number + 5);
  await expect(preview.locator('a.site-scene__hotspot')).toHaveCSS('border-top-width', '1px');
  await expect(spots).toHaveCount(1);
});

test('動きを減らす設定では静止表示になり、主要な操作は使える', async ({ page, context }) => {
  await login(context);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { base } = await sceneSite(page, '動きを減らすサイト');
  await page.goto(`${base}/r1`);
  await ready(page);
  const s = sceneEl(page);
  await expect(s).toHaveAttribute('data-motion', 'off');
  await expect(s).toHaveAttribute('data-rotate-rpm', '0');
  await expect(s).toHaveAttribute('data-animation', '');
  await expect(page.getByRole('button', { name: '動きを止める' })).toHaveCount(0);
  // 向きはキーで変えられる（自動では動かない）
  await page.getByRole('img', { name: 'リングライト R1の3D表示' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expectUsable(page, page.getByRole('link', { name: '資料を請求' }));

  await page.goto(`${base}/how`);
  await ready(page);
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(s).toHaveAttribute('data-step', '1');
});

test('the 3D comes back when the browser gives back the graphics context, or when somebody asks', async ({
  page,
  context,
}) => {
  await login(context);
  const { base } = await sceneSite(page, '描画が失われたサイト');
  await page.goto(`${base}/r1`);
  await ready(page);
  const s = sceneEl(page);
  const S = SITE_STRINGS.ja.scene;
  const stage = s.locator('.site-scene__stage');
  const take = () =>
    s.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
      const context = canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
      Object.assign(window, { giveBack: () => context.restoreContext() });
      context.loseContext();
    });
  await stage.focus();
  await take();
  await expect(s).toHaveAttribute('data-scene-reason', 'context-lost');
  await expect(s.locator('.site-scene__poster img')).toBeVisible();
  await expect(s.locator('canvas')).toBeHidden();
  await expect(s.getByText(S.failed)).toBeAttached();
  await expect(stage).toBeFocused();
  const again = s.getByRole('button', { name: S.again });
  await expect(again).toBeVisible();

  await page.evaluate(() => (window as unknown as { giveBack(): void }).giveBack());
  await ready(page);
  await expect(s.locator('canvas')).toBeVisible();
  await expect(s.getByText(S.shown)).toBeAttached();
  await expect(again).toHaveCount(0);
  await expect(stage).toBeFocused();

  // It does not have to come back: a new start takes a new context
  await take();
  await again.click();
  await ready(page);
  await expect(s.locator('canvas')).toHaveCount(1);
  await expect(again).toHaveCount(0);
});

test('WebGL が使えない環境では代替画像・説明・CTAで閲覧できる', async ({ page, context }) => {
  await login(context);
  await context.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error 試験のため WebGL だけを無効にする
    HTMLCanvasElement.prototype.getContext = function (type: string, ...args: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
      return (original as (...a: unknown[]) => unknown).call(this, type, ...args);
    };
  });
  const { base } = await sceneSite(page, 'WebGLなしサイト');
  await page.goto(`${base}/r1`);
  const s = sceneEl(page);
  await expect(s).toHaveAttribute('data-scene-state', 'fallback');
  await expect(s).toHaveAttribute('data-scene-reason', 'no-webgl');
  await expect(s.locator('canvas')).toHaveCount(0);
  await expect(s.locator('.site-scene__poster img')).toBeVisible();
  await expect(page.getByRole('img', { name: 'リングライト R1の3D表示' })).toBeVisible();
  await expectUsable(page, page.getByRole('link', { name: '資料を請求' }));

  await page.goto(`${base}/showroom`);
  await expect(s).toHaveAttribute('data-scene-state', 'fallback');
  await expect(page.locator('.site-scene__hotspots')).toHaveAttribute('data-overlay', 'off');
  await expectUsable(page, page.getByRole('link', { name: 'お問い合わせ' }));
  await expectNoHorizontalOverflow(page);
});

/** Counts frames in which the 3D canvas was emptied and shown before it was drawn again. */
function watchEmptiedCanvas() {
  const counts = { shown: 0, frames: 0, resized: 0 };
  (window as unknown as { __canvas: typeof counts }).__canvas = counts;
  let empty = false;
  for (const key of ['width', 'height'] as const) {
    const size = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, key)!;
    Object.defineProperty(HTMLCanvasElement.prototype, key, {
      ...size,
      // Setting the size of a canvas clears it, even when the size stays the same
      set(this: HTMLCanvasElement, value: number) {
        size.set!.call(this, value);
        if (!this.classList.contains('site-scene__canvas')) return;
        empty = true;
        counts.resized++;
      },
    });
  }
  const gl = WebGL2RenderingContext.prototype as unknown as Record<
    string,
    (...args: unknown[]) => unknown
  >;
  for (const key of [
    'drawArrays',
    'drawElements',
    'drawArraysInstanced',
    'drawElementsInstanced',
  ]) {
    const draw = gl[key]!;
    gl[key] = function (this: unknown, ...args: unknown[]) {
      empty = false;
      return draw.apply(this, args);
    };
  }
  // A message sent from an animation frame arrives after that frame has been painted
  const painted = new MessageChannel();
  painted.port1.onmessage = () => {
    if (!document.querySelector('[data-scene-state="ready"]')) return;
    counts.frames++;
    if (empty) counts.shown++;
  };
  const tick = () => {
    painted.port2.postMessage(0);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

test('the 3D canvas is never shown empty while its size changes', async ({ page, context }) => {
  await login(context);
  const { base } = await sceneSite(page, 'Canvas size');
  await page.addInitScript(watchEmptiedCanvas);
  await page.goto(`${base}/r1`);
  await ready(page);
  const { width, height } = page.viewportSize()!;
  for (let i = 1; i <= 6; i++) {
    await page.setViewportSize({ width: width - i * 10, height: height - i * 6 });
    await page.waitForTimeout(250);
  }
  const counts = await page.evaluate(
    () =>
      (window as unknown as { __canvas: { shown: number; frames: number; resized: number } })
        .__canvas,
  );
  expect(counts.resized).toBeGreaterThan(0);
  expect(counts.frames).toBeGreaterThan(6);
  expect(counts.shown).toBe(0);
});

test('the light follows the pointer, and rests when motion is reduced', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, 'Without a pointer the light moves with the page');
  await login(context);
  const site = await SiteApi.create(page.request, fx.org.id, 'Light');
  const { document } = await site.draft();
  await site.edit([
    {
      op: 'set_scene',
      pageId: document.pages[0]!.id,
      scene: {
        ...createScene('product_turntable', 'Light'),
        motion: { autoRotate: false, rotateSpeed: 0, scrollLinked: false },
        lighting: { preset: 'noir', intensity: 1, follow: true },
        objects: [
          {
            id: 'obj_ball000001',
            source: { kind: 'catalog', key: 'sphere' },
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            material: { kind: 'gloss', color: '#101010' },
          },
        ],
      },
    },
  ]);
  await page.goto(`/preview/${fx.org.slug}/${site.siteId}`);
  await ready(page);
  const canvas = sceneEl(page).locator('canvas');
  /** The picture once two in a row are the same. */
  const picture = async () => {
    let last = await canvas.screenshot();
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(250);
      const next = await canvas.screenshot();
      if (next.equals(last)) return next;
      last = next;
    }
    throw new Error('The picture never came to rest');
  };
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width * 0.1, height * 0.1);
  const left = await picture();
  await page.mouse.move(width * 0.9, height * 0.7);
  await expect.poll(async () => (await picture()).equals(left)).toBe(false);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(sceneEl(page)).toHaveAttribute('data-motion', 'off');
  const resting = await picture();
  await page.mouse.move(width * 0.1, height * 0.1);
  await page.waitForTimeout(400);
  expect((await picture()).equals(resting)).toBe(true);
});

test('GLB を差し替えると最新版に追従し、版を固定したページは変わらない。読込失敗は代替画像', async ({
  page,
  context,
  baseURL,
}) => {
  await login(context);
  const request = page.request;
  const model = await uploadAsset(request, baseURL!, fx.org.id, {
    name: 'swap.glb',
    mimeType: 'model/gltf-binary',
    buffer: buildTestGlb(),
  });
  const site = await SiteApi.create(request, fx.org.id, '差し替えサイト');
  const pinned = createPage({ title: '固定版', slug: 'pinned', kind: 'product' });
  const broken = createPage({ title: '読込失敗', slug: 'broken', kind: 'product' });
  const home = (await site.draft()).document.pages[0]! as unknown as SitePageDef;
  const turntable = (title: string) => createScene('product_turntable', title);
  await site.edit([
    {
      op: 'set_scene',
      pageId: home.id,
      scene: { ...turntable('最新版'), model: { asset: { assetId: model.id } } },
    },
    { op: 'add_page', page: pinned },
    {
      op: 'set_scene',
      pageId: pinned.id,
      scene: { ...turntable('固定版'), model: { asset: { assetId: model.id, version: 1 } } },
    },
    { op: 'add_page', page: broken },
    {
      op: 'set_scene',
      pageId: broken.id,
      scene: {
        ...turntable('読込失敗'),
        model: { asset: { assetId: '00000000-0000-4000-8000-00000000dead' } },
        fallbackImage: { assetId: fx.posterId },
      },
    },
  ]);
  const base = `/preview/${fx.org.slug}/${site.siteId}`;
  const s = sceneEl(page);
  await page.goto(base);
  await ready(page);
  await expect(s).toHaveAttribute('data-triangles', '12');

  await replaceAsset(request, baseURL!, fx.org.id, model.id, {
    name: 'swap-v2.glb',
    mimeType: 'model/gltf-binary',
    buffer: buildTestGlb({ shape: 'pyramid', color: [0.2, 0.5, 0.9] }),
  });
  await page.reload();
  await ready(page);
  await expect(s).toHaveAttribute('data-triangles', '6');
  await page.goto(`${base}/pinned`);
  await ready(page);
  await expect(s).toHaveAttribute('data-triangles', '12');

  await page.goto(`${base}/broken`);
  await expect(s).toHaveAttribute('data-scene-reason', 'load-error', { timeout: 15_000 });
  await expect(s).toHaveAttribute('data-scene-state', 'fallback');
  await expect(s.locator('.site-scene__poster img')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('3Dモデルを読み込めませんでした');
});

test('スタジオで回転を半分にする（対象は回転速度だけ）と、デザインの変更（R02・ブランド設定）', async ({
  page,
  context,
}) => {
  await login(context);
  const { site } = await sceneSite(page, '回転半減サイト');
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  const studio = new Studio(page);
  await studio.selectPage('リングライト R1', 'r1');
  const form = await studio.sceneForm();
  const speed = form.getByRole('spinbutton', { name: '回転速度（回/分）' });
  await expect(speed).toBeVisible();
  await expect(speed).toHaveValue('6');
  // 3Dを選んでいる間は、向きを直せるように止まっている
  const scene = await previewScene(page);
  await expect(scene).toHaveAttribute('data-scene-state', 'ready', { timeout: 15_000 });
  await expect(scene).toHaveAttribute('data-rotate-rpm', '0');
  const before = (await site.draft()).revision.number;
  await write(speed, '3');
  // 動きを変えると、新しい速さでしばらく回って見せる
  await expect(scene).toHaveAttribute('data-rotate-rpm', '3');
  await studio.revision(before + 1);
  await studio.saved();
  // 履歴に1つの版として残り、変わった所は回転速度の1件だけ
  await studio.open('履歴');
  const newest = page.getByLabel('版の履歴').locator(':scope > li').first();
  await expect(newest).toContainText('「リングライト R1」の3D演出の回転速度を変更');
  await newest.locator('.vx-history__open').click();
  const changes = newest.getByRole('list', { name: `版${before + 1}で変わったところ` });
  await expect(changes.getByRole('listitem')).toHaveCount(1);
  await expect(changes.getByRole('listitem')).toContainText('回転速度');
  await studio.closeSheets();
  // その後はまた止まる。「動きを確認」では、公開したときと同じように回る
  await expect(scene).toHaveAttribute('data-rotate-rpm', '0');
  await studio.play();
  await expect(scene).toHaveAttribute('data-rotate-rpm', '3');
  await studio.stopPlaying();
  await expect(scene).toHaveAttribute('data-rotate-rpm', '0');
  const latest = await site.draft();
  const prod = (latest.document.pages as unknown as SitePageDef[]).find((p) => p.slug === 'r1')!;
  expect(prod.scene!.motion.rotateSpeed).toBe(3);
  expect(prod.scene!.model!.animation).toEqual({ autoplay: true });

  // ブランドの主色を変えるとプレビューに反映される
  const design = await studio.open('デザイン');
  await write(design.getByLabel('主色', { exact: true }), '#0f766e');
  await studio.revision(before + 2);
  await studio.saved();
  await expect(page.getByTestId('preview').locator('.site-root')).toHaveCSS(
    '--site-primary',
    '#0f766e',
  );
});

test('3Dモデルがなくても、内蔵の部品を足し、つかんで動かし、1つずつ取り消せる', async ({
  page,
  context,
}) => {
  await login(context);
  const site = await SiteApi.create(page.request, fx.org.id, '部品で作る3D');
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  const studio = new Studio(page);
  const objects = async () => {
    const d = await site.draft();
    const home = (d.document.pages as unknown as SitePageDef[])[0]!;
    return { number: d.revision.number, all: home.scene?.objects ?? [] };
  };
  const { number: start } = await objects();

  // 3Dのないページに「箱」を足すと、3Dができて、足した部品が選ばれる
  const add = await studio.open('追加');
  await add.getByRole('radio', { name: '3D', exact: true }).click();
  await add
    .getByRole('region', { name: '立体', exact: true })
    .getByRole('button', { name: '箱', exact: true })
    .click();
  await studio.revision(start + 1);
  await studio.saved();
  await studio.closeSheets();
  const [box] = (await objects()).all;
  expect(box!.source).toEqual({ kind: 'catalog', key: 'box' });
  const scene = await previewScene(page);
  await expect(scene).toHaveAttribute('data-scene-state', 'ready', { timeout: 15_000 });
  await expect(page.getByRole('toolbar', { name: '箱の操作' })).toBeVisible();

  // 矢印のない所では部品そのものをつかめる。つかめる所では、カーソルが変わる
  const stage = scene.locator('.site-scene__stage');
  const area = (await scene.locator('.site-scene__canvas').boundingBox())!;
  let [x, y] = [0, 0];
  await expect(async () => {
    for (const [dx, dy] of [
      [-60, 40],
      [30, 30],
      [-45, 30],
    ] as const) {
      [x, y] = [area.x + area.width / 2 + dx, area.y + area.height / 2 + dy];
      await page.mouse.move(x - 2, y);
      await page.mouse.move(x, y);
      if ((await stage.evaluate((e) => getComputedStyle(e).cursor)) === 'move') return;
    }
    throw new Error('the box cannot be taken hold of');
  }).toPass({ timeout: 15_000 });

  // 床に立つ部品は、床に沿って動く。途中では保存せず、離したときに1つの版になる
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 6, { steps: 6 });
  expect((await objects()).number).toBe(start + 1);
  await page.mouse.up();
  await studio.revision(start + 2);
  const dragged = (await objects()).all[0]!;
  expect(dragged.position[0]).toBeGreaterThan(box!.position[0] + 0.1);
  expect(dragged.position[1]).toBe(box!.position[1]);
  expect({ ...dragged, position: null }).toEqual({ ...box, position: null });

  // 矢印キーで少しずつ。続けて押した分は1つの版
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await studio.revision(start + 3);
  await studio.saved();
  const nudged = (await objects()).all[0]!;
  expect(nudged.position[0]).toBeCloseTo(dragged.position[0] + 0.1, 2);

  // Rings around the object turn it where it stands
  await page.keyboard.press('e');
  let ring: [number, number] | null = null;
  await expect(async () => {
    for (let dx = 8; dx < area.width / 2 && !ring; dx += 5)
      for (const side of [1, -1]) {
        const at: [number, number] = [x + 60 + dx * side, y];
        await page.mouse.move(...at);
        if ((await stage.evaluate((e) => getComputedStyle(e).cursor)) === 'pointer') ring ??= at;
      }
    expect(ring).not.toBeNull();
  }).toPass({ timeout: 15_000 });
  await page.mouse.move(...ring!);
  await page.mouse.down();
  await page.mouse.move(ring![0] + 24, ring![1] + 40, { steps: 6 });
  await page.mouse.up();
  await studio.revision(start + 4);
  await studio.saved();
  const turned = (await objects()).all[0]!;
  const angles = (o: typeof turned) => o.rotation.map((v, i) => Math.abs(v - nudged.rotation[i]!));
  expect(Math.max(...angles(turned))).toBeGreaterThan(5);
  expect([turned.position[0], turned.position[2]]).toEqual([
    nudged.position[0],
    nudged.position[2],
  ]);

  // 消しても、取り消せば元の場所に戻る。その前の操作も1つずつ取り消せる
  await page.keyboard.press('Delete');
  await studio.revision(start + 5);
  expect((await objects()).all).toEqual([]);
  for (const [n, before] of [turned, nudged, dragged, box].entries()) {
    await studio.undo();
    await studio.revision(start + 6 + n);
    expect((await objects()).all).toEqual([before]);
  }
});

test('a copy made right after a step with the arrow keys keeps the step', async ({
  page,
  context,
}) => {
  await login(context);
  const site = await SiteApi.create(page.request, fx.org.id, '続けて操作', { template: 'launch' });
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  const studio = new Studio(page);
  const objects = async () => {
    const pages = (await site.draft()).document.pages as unknown as SitePageDef[];
    return pages[0]!.scene!.objects!;
  };
  const before = await objects();
  const row = (await studio.open('構成')).locator('.vx-rows--scene [data-layer-row]');
  await row.first().click();
  await row.nth(1).click();
  await studio.closeSheets();
  await expect(await previewScene(page)).toHaveAttribute('data-scene-state', 'ready', {
    timeout: 15_000,
  });
  // The arrow keys belong to the list as long as it has the focus
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(async () => (await objects()).length).toBe(before.length + 1);

  const after = await objects();
  const [old, moved] = [before[0]!, after.find((o) => o.id === before[0]!.id)!];
  const copy = after.find((o) => before.every((b) => b.id !== o.id))!;
  const steps = moved.position.map((v, i) => Math.abs(v - old.position[i]!));
  expect(Math.max(...steps)).toBeCloseTo(0.05, 3);
  expect(copy.position[0]).toBeCloseTo(moved.position[0] + 0.4, 2);
  expect(copy.position[2]).toBeCloseTo(moved.position[2] + 0.4, 2);
});

test('an object can be moved as soon as it is selected, on a slow connection too', async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'desktop',
    'The box stands elsewhere on a phone. Fingers have a test of their own',
  );
  await page.context().addCookies(fx.cookies);
  const site = await SiteApi.create(page.request, fx.org.id, 'すぐに動かす3D');
  const { document } = await site.draft();
  const box = {
    id: 'obj_box0000001',
    source: { kind: 'catalog', key: 'box' },
    position: [0, 0.5, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
  await site.edit([
    {
      op: 'set_scene',
      pageId: document.pages[0]!.id,
      scene: { ...createScene('product_turntable', '箱'), objects: [box] },
    },
  ]);
  const { revision } = await site.draft();
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  const studio = new Studio(page);
  await studio.ready();
  const preview = await previewScene(page);
  await expect(preview).toHaveAttribute('data-scene-state', 'ready', { timeout: 15_000 });
  await page.waitForLoadState('networkidle');
  // What is not there by now would come too late
  const late: string[] = [];
  await page.route('**/_next/static/**/*.js', async (route) => {
    late.push(route.request().url());
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue().catch(() => {});
  });
  const area = (await preview.locator('.site-scene__canvas').boundingBox())!;
  // On the box, and beside the arrows that will stand in its middle
  const [x, y] = [area.x + area.width / 2 - 60, area.y + area.height / 2 + 40];
  await page.mouse.click(x, y);
  await expect(page.getByRole('toolbar', { name: '箱の操作' })).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 6 });
  await page.mouse.up();
  await studio.revision(revision.number + 1);
  const moved = (await site.draft()).document.pages as unknown as SitePageDef[];
  expect(moved[0]!.scene!.objects![0]!.position).not.toEqual(box.position);
  expect(late).toEqual([]);
});

test('fingers on the selected 3D move the 3D, not the page: one an object, two the camera', async ({
  browser,
  browserName,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name === 'desktop', 'The gestures of a touch screen');
  test.skip(browserName !== 'chromium', 'Only Chromium lets a test move two fingers');
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    locale: 'ja-JP',
  });
  await login(context);
  const page = await context.newPage();
  const site = await SiteApi.create(page.request, fx.org.id, '指で動かす3D');
  const { document } = await site.draft();
  const scene = createScene('product_turntable', '箱');
  await site.edit([
    {
      op: 'set_scene',
      pageId: document.pages[0]!.id,
      scene: {
        ...scene,
        objects: [
          {
            id: 'obj_box0000001',
            source: { kind: 'catalog', key: 'box' },
            position: [0, 0.5, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
        ],
      },
    },
  ]);
  const saved = async () => {
    const d = await site.draft();
    const { scene } = (d.document.pages as unknown as SitePageDef[])[0]!;
    return { number: d.revision.number, scene: scene! };
  };
  const { number: start, scene: before } = await saved();
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  const studio = new Studio(page);
  await studio.ready();
  const preview = await previewScene(page);
  await expect(preview).toHaveAttribute('data-scene-state', 'ready', { timeout: 15_000 });
  const area = (await preview.locator('.site-scene__canvas').boundingBox())!;
  const middle: [number, number] = [area.x + area.width / 2, area.y + area.height / 2];
  const cdp = await context.newCDPSession(page);
  type Point = [x: number, y: number];
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: Point[]) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  /** Every finger goes from its first to its second place. */
  const gesture = async (...fingers: [from: Point, to: Point][]) => {
    for (let n = 1; n <= fingers.length; n++)
      await touch('touchStart', ...fingers.slice(0, n).map(([from]) => from));
    for (let i = 1; i <= 8; i++)
      await touch(
        'touchMove',
        ...fingers.map(
          ([a, b]): Point => [a[0] + ((b[0] - a[0]) * i) / 8, a[1] + ((b[1] - a[1]) * i) / 8],
        ),
      );
    await touch('touchEnd');
  };
  const scrolled = () =>
    page.locator('.vx-scroll').evaluate((pane) => pane.scrollTop + window.scrollY);
  const at = await scrolled();

  await page.touchscreen.tap(middle[0] + 14, middle[1] + 14);
  await expect(page.getByRole('toolbar', { name: '箱の操作' })).toBeVisible();
  await gesture([
    [middle[0] + 14, middle[1] + 14],
    [middle[0] + 14, middle[1] + 74],
  ]);
  await studio.revision(start + 1);
  const { scene: moved } = await saved();
  expect(moved.objects![0]!.position).not.toEqual(before.objects![0]!.position);
  expect({ ...moved, objects: null, stage: null }).toEqual({
    ...before,
    objects: null,
    stage: null,
  });
  expect(await scrolled()).toBe(at);

  // Two fingers that part bring the camera closer, whatever is selected
  await gesture(
    [
      [middle[0] - 30, middle[1]],
      [middle[0] - 60, middle[1]],
    ],
    [
      [middle[0] + 30, middle[1]],
      [middle[0] + 60, middle[1]],
    ],
  );
  await studio.revision(start + 2);
  const { scene: closer } = await saved();
  const distance = (s: typeof closer) => s.mobile?.distance ?? s.camera.distance;
  expect(distance(closer) / distance(moved)).toBeCloseTo(0.5, 1);
  expect(closer.objects).toEqual(moved.objects);
  expect(await scrolled()).toBe(at);
  await context.close();
});

test('旧スキーマ（v1）のサイトを開き、編集して現行版で保存できる', async ({ page, context }) => {
  await login(context);
  const { site, prod } = await sceneSite(page, '旧形式サイト');
  // 保存済みの版を v1 の形へ戻す（v1: model が素材参照そのもの、display なし）
  await withE2eDb(async (c) => {
    const { rows } = await c.query('select draft_revision_id from sites where id = $1', [
      site.siteId,
    ]);
    const revId = rows[0].draft_revision_id;
    const doc = (await c.query('select document from site_revisions where id = $1', [revId]))
      .rows[0].document;
    doc.schemaVersion = 1;
    for (const p of doc.pages) {
      if (!p.scene) continue;
      if (p.scene.model) p.scene.model = p.scene.model.asset;
      delete p.scene.display;
    }
    await c.query('update site_revisions set document = $1 where id = $2', [doc, revId]);
  });
  expect((await site.draft()).migratedFrom).toBe(1);

  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  await expect(
    page.getByText('以前の形式で作られたサイトを、今の形式に直して開きました。'),
  ).toBeVisible();
  const studio = new Studio(page);
  await studio.selectPage('リングライト R1', 'r1');
  await studio.closeSheets();
  await expect(await previewScene(page)).toHaveAttribute('data-using-model', 'true', {
    timeout: 15_000,
  });
  const before = (await site.draft()).revision.number;
  await studio.editSection(0, '見出し', 'リングライト R1（改訂）');
  await studio.revision(before + 1);
  await studio.saved();

  const after = await site.draft();
  expect(after.migratedFrom).toBeNull();
  expect(after.document.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
  const p = (after.document.pages as unknown as SitePageDef[]).find((x) => x.id === prod.id)!;
  // v1 にはアニメーション設定がないので、移行後は素材参照だけになる
  expect(p.scene!.model).toEqual({ asset: { assetId: fx.modelId } });
  expect(p.scene!.display).toEqual({ desktop: 'banner', mobile: 'banner' });
  // 再読込後も現行形式のまま表示できる
  await page.reload();
  await studio.ready();
  await expect(page.getByText('以前の形式で作られたサイト')).toHaveCount(0);
});
