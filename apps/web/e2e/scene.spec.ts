import {
  CURRENT_SCHEMA_VERSION,
  createPage,
  createScene,
  type Page as SitePageDef,
} from '@mirai/site-schema';
import { expect, test, type BrowserContext, type Cookie, type Page } from '@playwright/test';
import { buildTestGlb } from '../test/glb';
import { PNG_1x1 } from '../test/factories';
import { Studio } from './studio';
import {
  apiSignUp,
  expectNoHorizontalOverflow,
  expectUsable,
  replaceAsset,
  SiteApi,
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
/** 利用者の操作によらないレイアウトのずれ（CLS の合計）を記録する */
async function trackLayoutShift(context: BrowserContext) {
  await context.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[])
        if (!e.hadRecentInput) w.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
}
const layoutShift = (page: Page) =>
  page.evaluate(() => (window as unknown as { __cls: number }).__cls);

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
  await spot.click();
  await expect(page).toHaveURL(new RegExp(`${base}/r1$`));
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
  // 3D を選んで開いたときは詳しい設定が最初から開いている
  const speed = form.getByLabel('回転速度（回/分）');
  await expect(speed).toBeVisible();
  await expect(speed).toHaveValue('6');
  await speed.fill('3');
  await form.getByRole('button', { name: '3D演出を保存' }).click();
  const status = studio.ok;
  await expect(status).toContainText('「リングライト R1」の3D演出の回転速度を変更');
  // 変更は1件だけ（知らせの変更の一覧に区切りがない）
  await expect(status.locator('.vx-toast__changes')).toContainText('回転速度');
  await expect(status.locator('.vx-toast__changes')).not.toContainText('、');
  await expect(await previewScene(page)).toHaveAttribute('data-rotate-rpm', '3', {
    timeout: 15_000,
  });
  const latest = await site.draft();
  const prod = (latest.document.pages as unknown as SitePageDef[]).find((p) => p.slug === 'r1')!;
  expect(prod.scene!.motion.rotateSpeed).toBe(3);
  expect(prod.scene!.model!.animation).toEqual({ autoplay: true });

  // ブランドの主色を変えるとプレビューに反映される
  await studio.openRight('デザイン');
  await page.getByLabel('主色（ボタン・リンク）').fill('#0f766e');
  await page.getByRole('button', { name: 'デザインを保存' }).click();
  await expect(status).toContainText('デザインの主色を変更');
  await expect(page.getByTestId('preview').locator('.site-root')).toHaveCSS(
    '--site-primary',
    '#0f766e',
  );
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
  await expect(page.getByText('旧形式（v1）のデータを現在の形式で読み込みました')).toBeVisible();
  const studio = new Studio(page);
  await studio.selectPage('リングライト R1', 'r1');
  await studio.closeLeft();
  await expect(await previewScene(page)).toHaveAttribute('data-using-model', 'true', {
    timeout: 15_000,
  });
  await studio.editSection(0, '見出し', 'リングライト R1（改訂）');
  await expect(studio.ok).toContainText('保存しました');

  const after = await site.draft();
  expect(after.migratedFrom).toBeNull();
  expect(after.document.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
  const p = (after.document.pages as unknown as SitePageDef[]).find((x) => x.id === prod.id)!;
  // v1 にはアニメーション設定がないので、移行後は素材参照だけになる
  expect(p.scene!.model).toEqual({ asset: { assetId: fx.modelId } });
  expect(p.scene!.display).toEqual({ desktop: 'banner', mobile: 'banner' });
  // 再読込後も現行形式のまま表示できる
  await page.reload();
  await expect(page.getByText('旧形式（v1）')).toHaveCount(0);
});
