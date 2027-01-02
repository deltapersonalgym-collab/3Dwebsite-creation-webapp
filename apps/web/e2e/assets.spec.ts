import { expect, test, type APIRequestContext, type Cookie, type Page } from '@playwright/test';
import sharp from 'sharp';
import {
  apiSignUp,
  expectNoHorizontalOverflow,
  ownAddress,
  shotScale,
  SiteApi,
  snap,
  uploadAsset,
  withE2eDb,
} from './helpers';

// The media library: adding several files at once with a result for each, dropping and stopping, rights for all new
// files in one go, details that save themselves, new versions, where a file is used, deleting it or its earlier
// versions, finding, the keyboard, the limit of the plan, and what somebody without the right to change anything sees.

interface Fixture {
  cookies: Cookie[];
  org: { id: string; slug: string };
}
const isMobile = () => test.info().project.name === 'mobile-390';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const picture = (background: string, width = 1200, height = 800) =>
  sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer();
const png = async (name: string, background = '#41566b') => ({
  name,
  mimeType: 'image/png',
  buffer: await picture(background),
});

/** An organization of its own, so that its library begins empty */
async function start(
  request: APIRequestContext,
  name: string,
  plan: 'free' | 'team' = 'team',
): Promise<Fixture> {
  const { org } = await apiSignUp(request, `${name}（${test.info().project.name}）`, { plan });
  return { org, cookies: (await request.storageState()).cookies };
}
const assets = async (request: APIRequestContext, orgId: string) =>
  (
    (await (await request.get(`/api/v1/orgs/${orgId}/assets`)).json()) as {
      assets: { asset: { id: string; name: string; rights: string; source: string | null } }[];
    }
  ).assets.map((a) => a.asset);

const tile = (page: Page, name: string) =>
  page.getByRole('list', { name: '素材の一覧' }).getByRole('button', { name, exact: false });
const row = (page: Page, name: string) =>
  page.getByRole('list', { name: '素材の一覧' }).getByRole('listitem').filter({ hasText: name });
const details = (page: Page) => page.getByRole('complementary', { name: '素材の詳細' });
const chooser = (page: Page) => page.getByLabel('ファイルを追加', { exact: true }).last();
/** Survives everything but a new load of the page */
const mark = (page: Page) => page.evaluate(() => void ((window as { kept?: boolean }).kept = true));
const kept = (page: Page) => page.evaluate(() => (window as { kept?: boolean }).kept === true);

test.use({ ...shotScale(), ...ownAddress(61, 62) });

test('several files at once: each has its own result, and the rights are entered for all of them', async ({
  page,
}) => {
  const { org } = await start(page.request, '素材の追加');
  await page.goto(`/app/${org.slug}/assets`);
  await expect(page.getByText('素材はまだありません。')).toBeVisible();
  await mark(page);

  // The connection breaks once, for one of the files
  let broken = false;
  await page.route(`**/api/v1/orgs/${org.id}/assets`, async (route) => {
    const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
    if (route.request().method() !== 'POST' || broken || !body.includes('second.png'))
      return route.continue();
    broken = true;
    await route.abort();
  });
  await chooser(page).setInputFiles([
    await png('first.png'),
    await png('second.png', '#7b5a48'),
    { name: 'prices.txt', mimeType: 'text/plain', buffer: Buffer.from('not a picture') },
    await png('third.png', '#5d6b4a'),
  ]);
  await expect(tile(page, 'first.png')).toBeVisible();
  await expect(tile(page, 'third.png')).toBeVisible();
  await expect(row(page, 'second.png').getByRole('alert')).toContainText('通信できませんでした');
  await expect(row(page, 'prices.txt').getByRole('alert')).toContainText('対応していない');
  // Sending the same file again would not help
  await expect(row(page, 'prices.txt').getByRole('button', { name: '再試行' })).toHaveCount(0);
  await expect(page.getByText('2件を追加しました。')).toBeVisible();
  await snap(page, 'media-results', { mobile: true });

  await row(page, 'second.png').getByRole('button', { name: '再試行' }).click();
  await expect(tile(page, 'second.png')).toBeVisible();
  await page.getByRole('button', { name: '「prices.txt」を一覧から消す' }).click();
  await expect(row(page, 'prices.txt')).toHaveCount(0);

  await page.getByRole('button', { name: '権利と出典を入力' }).click();
  const dialog = page.getByRole('dialog', { name: '追加した2件の権利と出典' });
  await dialog.getByLabel('権利').selectOption('owned');
  await dialog.getByLabel('出典').fill('自社撮影');
  await dialog.getByRole('button', { name: '2件に保存' }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await assets(page.request, org.id);
  expect(saved.map((a) => [a.name, a.rights, a.source]).sort()).toEqual([
    ['first.png', 'owned', '自社撮影'],
    ['second.png', 'unknown', null],
    ['third.png', 'owned', '自社撮影'],
  ]);
  await expect(page.getByRole('button', { name: /^権利未確認/ })).toContainText('1');
  expect(await kept(page)).toBe(true);
  await expectNoHorizontalOverflow(page);
});

test('files can be dropped anywhere, and one on its way can be stopped', async ({ page }) => {
  const { org } = await start(page.request, '素材のドロップ');
  await page.goto(`/app/${org.slug}/assets`);
  // Nothing arrives: the upload stays on its way
  await page.route(`**/api/v1/orgs/${org.id}/assets`, (route) =>
    route.request().method() === 'POST' ? undefined : route.continue(),
  );
  const data = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(['x'.repeat(2000)], 'dropped.png', { type: 'image/png' }));
    return d;
  });
  // A browser goes on telling the page about files that are held over it
  await expect(async () => {
    await page.dispatchEvent('main', 'dragover', { dataTransfer: data });
    await expect(page.getByText('ドロップして追加')).toBeVisible({ timeout: 200 });
  }).toPass({ timeout: 10_000 });
  await page.dispatchEvent('main', 'drop', { dataTransfer: data });
  await expect(page.getByText('ドロップして追加')).toHaveCount(0);
  await expect(row(page, 'dropped.png').getByRole('progressbar')).toBeVisible();
  await expect(page.getByText('残り1件を追加中')).toBeVisible();
  await page.getByRole('button', { name: '「dropped.png」の追加をやめる' }).click();
  await expect(page.getByText('素材はまだありません。')).toBeVisible();
  expect(await assets(page.request, org.id)).toEqual([]);
});

test('details save themselves, show where the file is used, and take new versions', async ({
  page,
  baseURL,
}) => {
  const { org } = await start(page.request, '素材の詳細');
  const first = await png('front.png');
  const asset = await uploadAsset(page.request, baseURL!, org.id, first);
  const site = await SiteApi.create(page.request, org.id, 'リングライト');
  await site.edit([{ op: 'update_theme', changes: { logo: { assetId: asset.id } } }]);

  // The address opens the details
  await page.goto(`/app/${org.slug}/assets?asset=${asset.id}`);
  await mark(page);
  const panel = details(page);
  await expect(panel.getByRole('link', { name: 'リングライト' })).toBeVisible();
  await expect(panel).toContainText('最新版');
  await expect(panel).toContainText('1か所で使っているため、削除できません');
  await expect(panel.getByRole('button', { name: '削除' })).toHaveCount(0);

  await panel.getByLabel('名前').fill('正面の写真');
  await panel.getByLabel('権利').selectOption('licensed');
  await expect(panel.getByText('保存しました')).toBeVisible();
  // What was typed last is saved although the details close around it
  await panel.getByLabel('出典').fill('ひかり写真館');
  await page.getByRole('button', { name: '閉じる' }).click();
  await expect(panel).toHaveCount(0);
  await expect
    .poll(async () => (await assets(page.request, org.id)).map((a) => [a.name, a.rights, a.source]))
    .toEqual([['正面の写真', 'licensed', 'ひかり写真館']]);

  // A new version. The first one can still be fetched, byte for byte
  await tile(page, '正面の写真').click();
  await panel
    .getByLabel('差し替える')
    .last()
    .setInputFiles({ ...(await png('front-2.png', '#7b5a48')) });
  await expect(panel).toContainText('版2');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('link', { name: '版1をダウンロード' }).click(),
  ]);
  const chunks: Buffer[] = [];
  for await (const c of await download.createReadStream()) chunks.push(c as Buffer);
  expect(Buffer.concat(chunks).equals(first.buffer)).toBe(true);
  await snap(page, 'media-details', { mobile: true });

  // It takes up space until somebody deletes it. The latest one can only go with the whole file
  await expect(panel.getByRole('button', { name: '使っていない版をすべて削除' })).toHaveCount(0);
  await panel.getByRole('button', { name: '版1を削除' }).click();
  const question = page.getByRole('dialog', { name: '版1を削除しますか？' });
  await expect(question).toContainText('元に戻せません');
  await question.getByRole('button', { name: '削除' }).click();
  await expect(question).toHaveCount(0);
  await expect(panel.getByRole('heading', { name: '以前の版' })).toHaveCount(0);
  await expect(panel).toContainText('版2');
  const files = `/api/v1/orgs/${org.id}/assets/${asset.id}/file`;
  expect((await page.request.get(`${files}?v=1`)).status()).toBe(404);
  expect((await page.request.get(`${files}?v=2`)).status()).toBe(200);

  // Once no page uses it, it can be deleted
  await site.edit([{ op: 'update_theme', changes: {}, unset: ['logo'] }]);
  await page.reload();
  await panel.getByRole('button', { name: '削除', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '「正面の写真」を削除しますか？' });
  await expect(confirm).toContainText('元に戻せません');
  await confirm.getByRole('button', { name: '削除' }).click();
  await expect(page.getByText('素材はまだありません。')).toBeVisible();
  expect(await assets(page.request, org.id)).toEqual([]);
});

test('versions that nothing is fixed to go together, and an archived site is named before its file goes', async ({
  page,
  baseURL,
}) => {
  const { org } = await start(page.request, '素材の版');
  const asset = await uploadAsset(page.request, baseURL!, org.id, await png('logo.png'));
  for (const color of ['#7b5a48', '#5d6b4a', '#2f3e4e'])
    await page.request.post(`/api/v1/orgs/${org.id}/assets/${asset.id}/versions`, {
      headers: { origin: baseURL! },
      multipart: { file: await png('logo.png', color) },
    });
  const site = await SiteApi.create(page.request, org.id, '春の展示');
  await site.edit([{ op: 'update_theme', changes: { logo: { assetId: asset.id, version: 2 } } }]);
  const { siteId } = site;
  await page.request.patch(`/api/v1/orgs/${org.id}/sites/${siteId}`, { data: { archived: true } });

  await page.goto(`/app/${org.slug}/assets?asset=${asset.id}`);
  const panel = details(page);
  await expect(panel).toContainText('アーカイブ中');
  await expect(panel).toContainText('版2に固定');
  await expect(panel.getByRole('button', { name: '版2を削除' })).toHaveCount(0);
  await panel.getByRole('button', { name: '使っていない版をすべて削除' }).click();
  const versions = page.getByRole('dialog', { name: '使っていない版（2件）を削除しますか？' });
  await versions.getByRole('button', { name: '削除' }).click();
  await expect(panel.getByRole('link', { name: /^版\dをダウンロード$/ })).toHaveCount(1);
  await expect(panel.getByRole('link', { name: '版2をダウンロード' })).toBeVisible();
  await snap(page, 'media-versions', { mobile: true });

  // An archived site cannot let go of it, so the question says what is lost
  await panel.getByRole('button', { name: '削除', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '「logo.png」を削除しますか？' });
  await expect(confirm).toContainText('アーカイブしたサイト「春の展示」で使っています');
  await confirm.getByRole('button', { name: '削除' }).click();
  await expect(page.getByText('素材はまだありません。')).toBeVisible();
});

test('a name typed before the scripts of the page arrive is searched for', async ({
  page,
  baseURL,
}) => {
  const { org } = await start(page.request, '早い検索');
  for (let i = 1; i <= 9; i++)
    await uploadAsset(page.request, baseURL!, org.id, await png(`studio-${i}.png`));
  let run = () => {};
  const slow = new Promise<void>((done) => {
    run = done;
  });
  await page.route('**/_next/static/**/*.js', async (route) => {
    await slow;
    await route.continue();
  });
  await page.goto(`/app/${org.slug}/assets`, { waitUntil: 'commit' });
  const search = page.getByRole('searchbox', { name: '名前で探す' });
  await search.fill('studio-3');
  const list = page.getByRole('list', { name: '素材の一覧' }).getByRole('listitem');
  await expect(list).toHaveCount(9);
  run();
  await expect(list).toHaveCount(1, { timeout: 15_000 });
  await expect(search).toHaveValue('studio-3');
});

test('finding a file: by name, by kind, by open rights, and with the keyboard', async ({
  page,
  baseURL,
}) => {
  const { org } = await start(page.request, '素材を探す');
  for (let i = 1; i <= 8; i++)
    await uploadAsset(page.request, baseURL!, org.id, await png(`studio-${i}.png`));
  await uploadAsset(
    page.request,
    baseURL!,
    org.id,
    { name: 'catalog.pdf', mimeType: 'application/pdf', buffer: PDF },
    'unknown',
  );
  await page.goto(`/app/${org.slug}/assets`);
  const list = page.getByRole('list', { name: '素材の一覧' }).getByRole('listitem');
  await expect(list).toHaveCount(9);
  // Full-width letters find the same names
  await page.getByRole('searchbox', { name: '名前で探す' }).fill('ＳＴＵＤＩＯ-3');
  await expect(list).toHaveCount(1);
  await page.getByRole('searchbox', { name: '名前で探す' }).fill('ない名前');
  await expect(page.getByText('「ない名前」に一致する素材はありません。')).toBeVisible();
  await page.getByRole('button', { name: 'すべて表示' }).click();
  await page.getByRole('group', { name: '種類' }).getByRole('button', { name: /^文書/ }).click();
  await expect(list).toHaveCount(1);
  await expect(tile(page, 'catalog.pdf')).toBeVisible();
  await page
    .getByRole('group', { name: '種類' })
    .getByRole('button', { name: /^すべて/ })
    .click();
  await page.getByRole('button', { name: /^権利未確認/ }).click();
  await expect(list).toHaveCount(1);
  await page.getByRole('button', { name: /^権利未確認/ }).click();
  await expect(list).toHaveCount(9);
  if (isMobile()) return;

  await tile(page, 'catalog.pdf').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tile(page, 'studio-8.png')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(details(page)).toBeFocused();
  await expect(details(page).getByLabel('名前')).toHaveValue('studio-8.png');
  await page.keyboard.press('ArrowRight');
  await expect(details(page).getByLabel('名前')).toHaveValue('studio-7.png');
  await page.keyboard.press('Escape');
  await expect(details(page)).toHaveCount(0);
  await expect(tile(page, 'studio-7.png')).toBeFocused();
});

test('the limit of the plan opens the offer of a larger one', async ({ page, baseURL }) => {
  const { org } = await start(page.request, '素材の上限', 'free');
  const asset = await uploadAsset(page.request, baseURL!, org.id, await png('large.png'));
  await withE2eDb((c) =>
    c.query('update asset_versions set size = 500 * 1024 * 1024 where asset_id = $1', [asset.id]),
  );
  // The second file is refused only after the offer for the first one has been put away
  let release = () => {};
  const putAway = new Promise<void>((r) => (release = r));
  let sent = 0;
  await page.route(`**/api/v1/orgs/${org.id}/assets`, async (route) => {
    if (route.request().method() === 'POST' && ++sent === 2) await putAway;
    await route.continue();
  });
  await page.goto(`/app/${org.slug}/assets`);
  await chooser(page).setInputFiles([await png('one-more.png'), await png('two-more.png')]);
  const offer = page.getByRole('dialog', { name: '素材の保存容量が足りません' });
  await expect(offer).toContainText('Personal');
  await page.keyboard.press('Escape');
  await expect(offer).toHaveCount(0);
  release();
  for (const name of ['one-more.png', 'two-more.png'])
    await expect(row(page, name).getByRole('alert')).toBeVisible();
  // One offer for all files of one go. Trying again asks for it again
  await expect(offer).toHaveCount(0);
  await row(page, 'one-more.png').getByRole('button', { name: '再試行' }).click();
  await expect(offer).toBeVisible();
  expect(await assets(page.request, org.id)).toHaveLength(1);
});

test('somebody who may only look sees the facts, and nothing to change them with', async ({
  page,
  baseURL,
}) => {
  const { org } = await start(page.request, '素材の閲覧');
  const asset = await uploadAsset(page.request, baseURL!, org.id, await png('front.png'));
  await withE2eDb((c) =>
    c.query(`update memberships set role = 'viewer' where org_id = $1`, [org.id]),
  );
  await page.goto(`/app/${org.slug}/assets?asset=${asset.id}`);
  const panel = details(page);
  await expect(panel.getByRole('heading', { name: 'front.png' })).toBeVisible();
  await expect(panel.getByRole('definition').first()).toHaveText('自社所有');
  await expect(panel.getByRole('link', { name: 'ダウンロード' })).toBeVisible();
  await expect(panel.getByRole('textbox')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /差し替える|削除/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ファイルを追加' })).toHaveCount(0);
});
