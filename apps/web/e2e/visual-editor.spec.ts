import {
  expect,
  test,
  type APIRequestContext,
  type Cookie,
  type Locator,
  type Page,
} from '@playwright/test';
import { apiSignUp, expectNoHorizontalOverflow, SiteApi, uniqueEmail, withE2eDb } from './helpers';
import { Studio, write } from './studio';

// voxigon の制作スタジオ：既存サイトを開く → 見出しをキャンバスで直接編集 → CTA をドラッグで並べ替え →
// 3D を選んで AI で「回転だけ半分に」→ 取り消し → 再読込 → プレビュー・公開版と一致、を通常の画面で通す。
// 手の編集は AI を呼ばない・AI は選んだ部品の許可された項目だけを変える・1回のドラッグは1つの版・
// AI の作業中の手の変更は消えない・閲覧のみの利用者は編集できない、を確かめる。PC と幅390pxの両方で動かす。
// AI はワーカーの模擬AI（規則で応答。実推論の品質の証跡にはしない）。

const BRIEF =
  '店舗・オフィス向けのLED照明メーカー「ヒカリ照明」です。主力製品のリングライト R1（直径45cm、調光・調色対応）を紹介し、設備担当者からの資料請求につなげたい。';

let fx: { cookies: Cookie[]; org: { id: string; slug: string } };

test.beforeAll(async ({ playwright }, testInfo) => {
  const request = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL!,
    extraHTTPHeaders: {
      'x-forwarded-for': testInfo.project.name === 'desktop' ? '203.0.113.31' : '203.0.113.41',
    },
  });
  const { org } = await apiSignUp(request, `ビジュアル編集（${testInfo.project.name}）`);
  fx = { cookies: (await request.storageState()).cookies, org };
  await request.dispose();
});

interface Section {
  id: string;
  type: string;
  props: Record<string, unknown>;
}
interface Doc {
  pages: {
    id: string;
    slug: string;
    sections: Section[];
    scene?: { motion: { rotateSpeed: number } };
  }[];
}

/** AI の初稿（API・模擬AI）で作った既存サイト */
async function existingSite(request: APIRequestContext, name: string) {
  const site = await SiteApi.create(request, fx.org.id, name);
  const base = `/api/v1/orgs/${fx.org.id}/sites/${site.siteId}`;
  const res = await request.post(`${base}/ai/runs`, {
    data: {
      kind: 'draft',
      instruction: BRIEF,
      requestId: `req_${Date.now()}${Math.random().toString(36).slice(2, 8)}`,
      baseRevisionId: site.head,
    },
  });
  expect([200, 202], await res.text()).toContain(res.status());
  const runId = (await res.json()).run.id as string;
  await expect
    .poll(async () => (await (await request.get(`${base}/ai/runs/${runId}`)).json()).run.status, {
      timeout: 30_000,
    })
    .toBe('succeeded');
  await site.draft();
  return site;
}

async function doc(site: SiteApi) {
  const d = await site.draft();
  return { doc: d.document as unknown as Doc, number: d.revision.number };
}
const home = (d: Doc) => d.pages.find((p) => p.slug === '')!;
const order = (d: Doc) => home(d).sections.map((s) => s.type);

/** AI の依頼（POST）の数を数える。手の編集では増えない */
function countAiPosts(page: Page) {
  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/ai\/runs/.test(r.url())) calls.push(r.url());
  });
  return calls;
}

async function saved(page: Page) {
  await expect(new Studio(page).saveState).toHaveAttribute('data-state', 'saved');
}

test('既存サイトで、見出しの直接編集 → CTA の並べ替え → 3D の回転だけ AI で半分 → 取り消し → 再読込 → プレビュー・公開版と一致', async ({
  page,
}) => {
  test.setTimeout(120_000);
  page.on('dialog', (d) => void d.accept());
  await page.context().addCookies(fx.cookies);
  const site = await existingSite(page.request, '直接編集の確認');
  const studio = new Studio(page);
  const ai = countAiPosts(page);

  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  await expect(studio.preview).toBeVisible();
  const h1 = studio.preview.locator('h1').first();
  const start = await doc(site);
  const heading0 = home(start.doc).sections[0]!.props.heading as string;
  const speed0 = home(start.doc).scene!.motion.rotateSpeed;

  await test.step('見出しをダブルクリックして1文字直し、Enterで確定（AIを呼ばない）', async () => {
    await h1.dblclick();
    await expect(page.getByTestId('inline-editor')).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.type('社');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('inline-editor')).toHaveCount(0);
    await saved(page);
    await expect(h1).toHaveText(`${heading0}社`);
    const d = await doc(site);
    expect(home(d.doc).sections[0]!.props.heading).toBe(`${heading0}社`);
    expect(d.number).toBe(start.number + 1);
    expect(ai).toHaveLength(0);
  });

  const before = await doc(site);
  expect(order(before.doc)).toEqual(['hero', 'features', 'cta']);
  await test.step('CTAを特長の上へ（PCはドラッグ、狭い画面はキーボード）。1回の操作で版は1つ', async () => {
    if (!studio.narrow) {
      const cta = studio.preview.locator('section[data-vx-section="cta"]').first();
      await cta.scrollIntoViewIfNeeded();
      const box = (await cta.boundingBox())!;
      await page.mouse.click(box.x + 24, box.y + 12);
      const handle = page.getByTestId('section-drag');
      await expect(handle).toBeVisible();
      const hb = (await handle.boundingBox())!;
      const feat = (await studio.preview
        .locator('section[data-vx-section="features"]')
        .first()
        .boundingBox())!;
      await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
      await page.mouse.down();
      await page.mouse.move(hb.x + 5, feat.y + 30, { steps: 8 });
      // ドラッグ中は差し込み位置を示す（保存はまだ）
      await expect(page.getByTestId('drop-indicator')).toBeVisible();
      await page.mouse.move(hb.x + 5, feat.y + 10, { steps: 3 });
      expect((await doc(site)).number).toBe(before.number);
      await page.mouse.up();
    } else {
      // キーボードの代わりの操作：レイヤーで選び Alt+↑
      await studio.open('構成');
      const row = studio.section(2).locator('.vx-row__select').first();
      await row.focus();
      await page.keyboard.press('Alt+ArrowUp');
    }
    await saved(page);
    await expect
      .poll(async () => order((await doc(site)).doc))
      .toEqual(['hero', 'cta', 'features']);
    expect((await doc(site)).number).toBe(before.number + 1);
    expect(ai).toHaveLength(0);
  });

  await test.step('3Dを選び「回転だけ半分に」：提案を確かめてから適用。変わるのは回転速度だけ', async () => {
    const pre = await doc(site);
    await studio.sceneForm();
    const part = page.getByTestId('part-ai');
    await expect(part.getByTestId('part-ai-target')).toContainText('3D演出');
    await part.getByRole('button', { name: '回転だけ半分に' }).click();
    await expect(part.getByTestId('part-ai-apply')).toBeVisible({ timeout: 30_000 });
    await expect(part.getByTestId('part-ai-diff')).toContainText('回転');
    await expect(part).toContainText('模擬AI（実推論ではありません）');
    // 提案の段階では下書きは変わらない
    expect((await doc(site)).number).toBe(pre.number);
    await part.getByTestId('part-ai-apply').click();
    await expect(part.getByTestId('part-ai-status')).toHaveText('適用しました');
    const post = await doc(site);
    expect(post.number).toBe(pre.number + 1);
    expect(home(post.doc).scene!.motion.rotateSpeed).toBe(speed0 / 2);
    // 範囲外の変更は0件：回転速度を除けば同じ文書
    const strip = (d: Doc) => {
      const c = structuredClone(d);
      home(c).scene!.motion.rotateSpeed = 0;
      return c;
    };
    expect(strip(post.doc)).toEqual(strip(pre.doc));
    // AI の依頼は「作成」と「適用」の2回だけ
    expect(ai.filter((u) => /\/ai\/runs$/.test(u))).toHaveLength(1);
    expect(ai.filter((u) => /\/apply$/.test(u))).toHaveLength(1);
  });

  await test.step('直前の変更（AIの適用）を取り消す → 再読込しても整合', async () => {
    await studio.undo();
    await expect(studio.ok.filter({ hasText: 'の変更を取り消しました' })).toBeVisible();
    await page.reload();
    await expect(studio.preview).toBeVisible();
    const d = await doc(site);
    expect(home(d.doc).scene!.motion.rotateSpeed).toBe(speed0);
    expect(home(d.doc).sections[0]!.props.heading).toBe(`${heading0}社`);
    expect(order(d.doc)).toEqual(['hero', 'cta', 'features']);
    await expect(h1).toHaveText(`${heading0}社`);
    if (studio.narrow) await expectNoHorizontalOverflow(page);
  });

  await test.step('公開前のプレビューと公開版：編集用の印がなく、見出し・並びが下書きと一致', async () => {
    const pv = await studio.openPreview();
    await expect(pv.getByRole('heading', { level: 1 })).toHaveText(`${heading0}社`);
    expect(await pv.locator('[data-vx-path],[data-vx-section],[data-vx-actions]').count()).toBe(0);
    // 3D の操作の説明・一時停止のボタンは準備ができてから出る。両方のページで 3D が落ち着いてから本文を比べる
    await expect(pv.locator('[data-scene-state]').first()).toHaveAttribute(
      'data-scene-state',
      /^(ready|fallback)$/,
      { timeout: 30_000 },
    );
    const pvText = await pv.locator('main').innerText();
    await pv.close();

    const res = await page.request.post(
      `/api/v1/orgs/${fx.org.id}/sites/${site.siteId}/publications`,
      { data: { requestId: `vx_${Date.now()}abcdef`, revisionId: site.head } },
    );
    expect(res.status(), await res.text()).toBe(202);
    const id = (await res.json()).publication.id as string;
    await expect
      .poll(
        async () =>
          (
            await (
              await page.request.get(
                `/api/v1/orgs/${fx.org.id}/sites/${site.siteId}/publications/${id}`,
              )
            ).json()
          ).publication.status,
        { timeout: 30_000 },
      )
      .toBe('succeeded');
    const d = (await site.draft()) as unknown as { site: { subdomain: string } };
    const port = new URL(test.info().project.use.baseURL!).port;
    const pub = await page.context().newPage();
    await pub.goto(`http://${d.site.subdomain}.sites.localhost:${port}/`);
    await expect(pub.getByRole('heading', { level: 1 })).toHaveText(`${heading0}社`);
    const html = await pub.content();
    expect(html).not.toContain('data-vx-');
    expect(html).not.toContain('vx-inline-editor');
    // 管理画面の部品（スタジオの CSS・JS・Next.js の管理画面の配信物）を公開ページに配信しない
    expect(html).not.toMatch(
      /vx-(studio|bar|rail|panel|view|frame|layers|row|inspector|notice|actionbar|topbar|stage|partai|toast)/,
    );
    expect(html).not.toContain('/_next/');
    await expect(pub.locator('[data-scene-state]').first()).toHaveAttribute(
      'data-scene-state',
      /^(ready|fallback)$/,
      { timeout: 30_000 },
    );
    const pubText = await pub.locator('main').innerText();
    expect(pubText.replace(/\s+/g, '')).toBe(pvText.replace(/\s+/g, ''));
    await pub.close();
  });
});

test('AI の提案を待つ間も手で編集でき、手の変更は消えない。後で手を入れた項目への古い提案は適用しない', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.context().addCookies(fx.cookies);
  const site = await existingSite(page.request, 'AIと手の編集の確認');
  const studio = new Studio(page);
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  const h1 = studio.preview.locator('h1').first();
  const long = 'ヒカリ照明の店舗とオフィスのためのLED照明、調光と調色に対応したリングライト';

  // 見出しを長くしておく（模擬AIの「もっと短く」が変更を返すように）
  await h1.dblclick();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(long);
  await page.keyboard.press('Enter');
  await saved(page);

  const askShorter = async () => {
    // 狭い画面では開いた欄がページに重なるので、閉じてから選ぶ
    await studio.closeSheets();
    await h1.click();
    await page.getByTestId('toolbar-ai').click();
    const part = page.getByTestId('part-ai');
    await expect(part.getByTestId('part-ai-target')).toContainText('見出し');
    await part.getByLabel('依頼内容').fill('もっと短く');
    await part.getByRole('button', { name: 'AIに依頼' }).click();
    await expect(part.getByTestId('part-ai-apply')).toBeVisible({ timeout: 30_000 });
    return part;
  };

  await test.step('提案を待つ間に別の項目（サブ見出し）を手で直す → 適用しても手の変更は残る', async () => {
    const part = await askShorter();
    await studio.closeSheets();
    const sub = studio.preview.locator('[data-vx-path="props.subheading"]').first();
    await sub.dblclick();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('手で直したサブ見出し');
    await page.keyboard.press('Enter');
    await saved(page);
    // 見出しを選び直すと、その部品への AI の提案が出る
    await h1.click();
    await studio.open('設定');
    await part.getByTestId('part-ai-apply').click();
    await expect(part.getByTestId('part-ai-status')).toHaveText('適用しました');
    const d = home((await doc(site)).doc).sections[0]!.props;
    expect((d.heading as string).length).toBeLessThan(long.length);
    expect(d.subheading).toBe('手で直したサブ見出し');
  });

  await test.step('提案の後に同じ見出しを手で直したら、古い提案は適用されない', async () => {
    const part = await askShorter();
    await studio.closeSheets();
    await h1.dblclick();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('手で決めた見出し');
    await page.keyboard.press('Enter');
    await saved(page);
    // 見出しを選び直すと、その部品への AI の提案が出る
    await h1.click();
    await studio.open('設定');
    await part.getByTestId('part-ai-apply').click();
    await expect(part.getByTestId('part-ai-status')).toHaveText('適用せず（後で変更あり）');
    expect(home((await doc(site)).doc).sections[0]!.props.heading).toBe('手で決めた見出し');
    await expect(h1).toHaveText('手で決めた見出し');
  });
});

test('a heading keeps the line breaks people write: on the canvas, in the settings, on the page', async ({
  page,
}) => {
  await page.context().addCookies(fx.cookies);
  const site = await existingSite(page.request, '見出しの改行');
  const studio = new Studio(page);
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  await studio.ready();
  const h1 = studio.preview.locator('h1').first();
  const written = async () => home((await doc(site)).doc).sections[0]!.props.heading;
  const lines = (heading: Locator) =>
    heading.evaluate((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      return new Set([...text.getClientRects()].map((r) => Math.round(r.top))).size;
    });

  // Enter would finish, together with Shift it begins a new line
  await h1.dblclick();
  await expect(page.getByTestId('inline-editor')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('音を、');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('部屋に');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('inline-editor')).toHaveCount(0);
  await saved(page);
  expect(await written()).toBe('音を、\n部屋に');
  expect(await lines(h1)).toBe(2);

  // The settings show the same lines. Blank ones are not kept
  const form = await studio.sectionForm(0);
  const field = form.getByLabel('見出し', { exact: true });
  await expect(field).toHaveValue('音を、\n部屋に');
  await write(field, '部屋に、\n\n音を\n');
  await saved(page);
  await expect.poll(written).toBe('部屋に、\n音を');
  // The text below it does the same
  await write(form.getByLabel('サブ見出し', { exact: true }), '一行目。\n二行目。');
  await saved(page);
  await studio.closeSheets();

  const preview = await studio.openPreview();
  expect(await lines(preview.getByRole('heading', { level: 1 }))).toBe(2);
  expect(await lines(preview.getByText('一行目。'))).toBe(2);
});

test('the arrow keys walk through the structure, and open and close its rows', async ({ page }) => {
  await page.context().addCookies(fx.cookies);
  const site = await SiteApi.create(page.request, fx.org.id, 'キーで構成', { template: 'story' });
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  const panel = await new Studio(page).open('構成');
  const row = panel.getByRole('group', { name: '3D演出' }).locator('[data-layer-row]');
  const objects = panel.getByRole('list', { name: '3Dに置いたもの' });
  const press = async (key: string, focused: number, open: boolean) => {
    await page.keyboard.press(key);
    await expect(objects).toHaveCount(open ? 1 : 0);
    await expect(row.nth(focused)).toBeFocused();
  };
  await row.first().focus();
  // Right opens a row and leads into it, left leads out and closes it
  await press('ArrowRight', 0, true);
  await press('ArrowRight', 1, true);
  await press('ArrowDown', 2, true);
  await press('ArrowRight', 2, true);
  await press('ArrowLeft', 0, true);
  await press('ArrowLeft', 0, false);
  await press('ArrowLeft', 0, false);
});

test('the menu of the site opens over the page while it is tried out, as it does when published', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'One browser is enough: the frame is the phone');
  await page.context().addCookies(fx.cookies);
  const site = await SiteApi.create(page.request, fx.org.id, '小さな事務所', {
    template: 'corporate',
  });
  const studio = new Studio(page);
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  await studio.ready();
  await studio.device('スマホ');
  await studio.play();
  const root = page.getByTestId('preview').locator('.site-root');
  const menu = root.getByRole('navigation', { name: 'サイト内' });
  await expect(menu).toBeHidden();
  await root.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await expect(menu.getByRole('link').first()).toBeVisible();
  const [over, under] = [(await menu.boundingBox())!, (await root.boundingBox())!];
  expect(over.x).toBeCloseTo(under.x, 0);
  expect(over.y).toBeCloseTo(under.y, 0);
  expect(over.width).toBeCloseTo(under.width, 0);
  await menu.getByRole('button', { name: 'メニューを閉じる', exact: true }).click();
  await expect(menu).toBeHidden();
  await root.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await studio.stopPlaying();
  await expect(menu).toBeHidden();
});

test('the plus between two sections leads to the 3D as well', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The plus follows the mouse');
  await page.context().addCookies(fx.cookies);
  const site = await SiteApi.create(page.request, fx.org.id, '差し込む', { template: 'corporate' });
  const studio = new Studio(page);
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  await studio.ready();
  const second = studio.preview.locator('section[data-vx-section]').nth(1);
  await second.scrollIntoViewIfNeeded();
  const box = (await second.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 40);
  await page.mouse.move(box.x + box.width / 2, box.y + 2, { steps: 4 });
  await page.getByTestId('insert-here').click();
  const add = studio.panel('追加');
  const kind = (name: string) => add.getByRole('radio', { name, exact: true });
  await expect(kind('セクション')).toBeChecked();
  await kind('3D').click();
  await expect(kind('3D')).toBeChecked();
  await expect(add.getByRole('region', { name: '立体', exact: true })).toBeVisible();
});

test('メインビジュアルの重ね要素：領域の中でドラッグ・キーボードで動かす。1回の操作で版は1つ。PC とスマホは別の位置', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.context().addCookies(fx.cookies);
  const site = await existingSite(page.request, '重ね要素の確認');
  const studio = new Studio(page);
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  const overlayNow = async () => {
    const hero = home((await doc(site)).doc).sections[0]!;
    return (hero.props.overlays as { box: Box; mobileBox?: Box; text: string }[])[0]!;
  };
  type Box = { x: number; y: number; w: number };
  const boxNow = async () => {
    const o = await overlayNow();
    return (studio.narrow ? (o.mobileBox ?? o.box) : o.box) as Box;
  };

  // 設定で重ねる文字を足す。足した文字はすぐに選ばれるので、続けて文言を書ける
  const form = await studio.sectionForm(0);
  await form.getByRole('button', { name: '重ねる文字' }).click();
  await write(form.getByLabel('重ね要素', { exact: true }), '新製品');
  await saved(page);
  await studio.closeSheets();
  const ov = studio.preview.locator('[data-vx-overlay]').first();
  await expect(ov).toHaveText('新製品');
  // 足した要素は選ばれたままなので、すぐにつかめる
  const mv = page.getByTestId('overlay-move');
  await expect(mv).toBeVisible();

  await test.step('ドラッグ：領域の端で止まり、端の線を出す。離したときに1つの版', async () => {
    const n0 = (await doc(site)).number;
    const b = (await mv.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    // To the edge of the window: a tested Firefox hears nothing of a mouse beyond it
    const edge = page.viewportSize()!.width - 1;
    await page.mouse.move(edge, b.y + b.height / 2 + 20, { steps: 8 });
    await expect(page.getByTestId('align-guide').first()).toBeVisible();
    expect((await doc(site)).number).toBe(n0);
    await page.mouse.up();
    await saved(page);
    await expect.poll(async () => (await doc(site)).number).toBe(n0 + 1);
    const box = await boxNow();
    expect(box.x + box.w).toBeCloseTo(100, 0);
  });

  await test.step('キーボード：矢印で1%ずつ。続けて押した分は1つの版', async () => {
    const n0 = (await doc(site)).number;
    const before = await boxNow();
    await mv.focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await doc(site)).number, { timeout: 5_000 }).toBe(n0 + 1);
    const after = await boxNow();
    expect(after.x).toBeCloseTo(before.x - 3, 1);
    expect(after.y).toBe(before.y);
  });

  if (!studio.narrow)
    await test.step('スマホの位置は別：スマホで動かしてもPCの位置は変わらない', async () => {
      const pc = (await overlayNow()).box;
      await studio.device('スマホ');
      if (!(await mv.isVisible())) await ov.click();
      await mv.focus();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect.poll(async () => (await overlayNow()).mobileBox?.y).toBeCloseTo(pc.y + 2, 1);
      expect((await overlayNow()).box).toEqual(pc);
      // 取り消すとスマホの位置は PC と同じに戻る
      await studio.undo();
      await expect.poll(async () => (await overlayNow()).mobileBox).toBeUndefined();
    });
  // 公開用の描画では、重ね要素は文字として HTML に残る（編集用の印はない）
  expect((await overlayNow()).text).toBe('新製品');
});

test('2つのボタンの入れ替え：文言と行き先が一緒に動く。行き先の種類が違っても、取り消すと元どおり', async ({
  page,
}) => {
  await page.context().addCookies(fx.cookies);
  const site = await SiteApi.create(page.request, fx.org.id, 'ボタンの入れ替え');
  const first = (await doc(site)).doc.pages[0]!;
  const ask = { label: '資料を請求する', action: { type: 'page', pageId: first.id } };
  const call = { label: '電話で相談する', action: { type: 'tel', number: '03-1234-5678' } };
  await site.edit([
    {
      op: 'update_section',
      pageId: first.id,
      sectionId: first.sections[0]!.id,
      changes: { props: { primaryCta: ask, secondaryCta: call } },
    },
  ]);
  const now = async () => {
    const d = await doc(site);
    const { primaryCta, secondaryCta } = d.doc.pages[0]!.sections[0]!.props;
    return { number: d.number, buttons: [primaryCta, secondaryCta] };
  };
  const { number: start } = await now();

  const studio = new Studio(page);
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  await studio.closeSheets();
  const buttons = studio.preview.locator('[data-vx-actions] [data-vx-cta]');
  await expect(buttons).toHaveText([ask.label, call.label]);
  await buttons.first().click();
  const swap = page.getByTestId('cta-drag');
  await expect(swap).toBeVisible();
  if (studio.narrow) await swap.click();
  else {
    // 選んだボタンを、もう一方の向こう側まで引く
    const [a, b] = [(await buttons.first().boundingBox())!, (await buttons.last().boundingBox())!];
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 4, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
  }
  await studio.revision(start + 1);
  await expect(buttons).toHaveText([call.label, ask.label]);
  expect((await now()).buttons).toEqual([call, ask]);

  await studio.undo();
  await studio.revision(start + 2);
  await expect(buttons).toHaveText([ask.label, call.label]);
  expect((await now()).buttons).toEqual([ask, call]);
});

test('閲覧のみの利用者はキャンバスでも API でも編集できない', async ({
  playwright,
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '権限の判定は端末によらないため PC で1回');
  const baseURL = testInfo.project.use.baseURL!;
  const owner = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.32' },
    storageState: { cookies: fx.cookies, origins: [] },
  });
  const site = await SiteApi.create(owner, fx.org.id, '閲覧のみの確認');
  const home = (await site.draft()).document.pages[0]!;
  const spacious = { pageId: home.id, sectionId: home.sections[0]!.id };
  await site.edit([{ op: 'update_section', ...spacious, changes: { style: { padTop: 120 } } }]);
  const email = uniqueEmail('viewer');
  expect(
    (
      await owner.post(`/api/v1/orgs/${fx.org.id}/invitations`, { data: { email, role: 'viewer' } })
    ).status(),
  ).toBe(200);
  const viewer = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.33' },
  });
  await apiSignUp(viewer, '閲覧者の組織', { plan: 'free', email, displayName: '閲覧 七子' });
  const body = await withE2eDb(
    async (c) =>
      (
        await c.query(
          `select body_text from email_outbox where to_address = $1 and kind = 'invitation'
           order by created_at desc limit 1`,
          [email],
        )
      ).rows[0]?.body_text as string,
  );
  const token = body.match(/token=([A-Za-z0-9_-]+)/)![1]!;
  expect((await viewer.post('/api/v1/invitations/accept', { data: { token } })).status()).toBe(200);

  // API：編集は 403
  const v = new SiteApi(viewer, fx.org.id, site.siteId);
  await v.draft();
  const res = await viewer.post(`/api/v1/orgs/${fx.org.id}/sites/${site.siteId}/edits`, {
    data: { baseRevisionId: v.head, ops: [{ op: 'update_meta', changes: { name: '変更' } }] },
  });
  expect(res.status()).toBe(403);

  // 画面：閲覧のみの表示。ダブルクリックしても編集欄は開かず、AI の編集もない
  const ctx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.34' } });
  await ctx.addCookies((await viewer.storageState()).cookies);
  const page = await ctx.newPage();
  await page.goto(`/app/${fx.org.slug}/sites/${site.siteId}`);
  await expect(page.getByText('閲覧のみの権限です。編集はできません')).toBeVisible();
  await page.getByTestId('preview').locator('h1').first().dblclick();
  await expect(page.getByTestId('inline-editor')).toHaveCount(0);
  await expect(page.getByTestId('toolbar-ai')).toHaveCount(0);
  await expect(page.getByTestId('part-ai')).toHaveCount(0);
  // The settings show their values. Nothing among them takes a click or looks as if it did
  const settings = await new Studio(page).sectionForm(0);
  const heading = settings.getByLabel('見出し', { exact: true });
  await expect(heading).toBeDisabled();
  await expect(heading).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(settings.getByRole('button', { name: '画像: なし' })).toBeDisabled();
  await expect(settings.getByRole('spinbutton', { name: '上の余白' })).toHaveValue('120');
  await expect(settings.locator(':is(button, input, select, textarea):enabled')).toHaveCount(0);
  await ctx.close();
  await owner.dispose();
  await viewer.dispose();
});
