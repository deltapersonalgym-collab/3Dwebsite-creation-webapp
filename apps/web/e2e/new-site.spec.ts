import { expect, test, type Page } from '@playwright/test';
import {
  apiSignUp,
  expectNoHorizontalOverflow,
  loseAnswers,
  lostConnection,
  ownAddress,
  SiteApi,
  snap,
  withE2eDb,
} from './helpers';
import { openTemplate, Studio } from './studio';

// A new site from a template, and the list of sites with a picture of each one (T-115).

test.use(ownAddress(44, 45));

const thumb = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { name, level: 2 }) });
/** The picture of the 3D has arrived and is not a broken link. */
const drawn = (page: Page, name: string) =>
  thumb(page, name)
    .locator('.site-scene__poster img')
    .first()
    .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);

test('a new site: look at a template, type a name, and find the site in the list', async ({
  page,
  request,
}) => {
  const { org } = await apiSignUp(request, 'Kiln 試験');
  await page.context().addCookies((await request.storageState()).cookies);
  const home = `/app/${org.slug}`;
  await page.goto(home);
  await expect(
    page.getByRole('heading', { name: 'どんなサイトを作りますか', level: 1 }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, 'site-templates', { mobile: true });

  // The page of the template takes the name while it is typed
  const template = await openTemplate(page, '製品の発表');
  const view = template.locator('.vx-template__stage');
  await expect(view.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(template.getByLabel('サイト名')).toHaveValue('Kiln 試験');
  await template.getByLabel('サイト名').fill('Kiln');
  await expect(view.locator('.site-header')).toContainText('Kiln');
  await expectNoHorizontalOverflow(page);
  await snap(page, 'site-template', { mobile: true });

  // Its links lead to its own pages, not away from here
  await expect(view.getByRole('heading', { level: 1 })).toContainText('部屋の真ん中に');
  if (page.viewportSize()!.width > 900) {
    await view.getByRole('navigation').getByRole('link', { name: 'お問い合わせ' }).click();
    await expect(view.getByRole('heading', { level: 1 })).toHaveText('お問い合わせ');
    await template.getByRole('button', { name: 'スマホの画面で見る' }).click();
    await expect(template.getByRole('button', { name: 'スマホの画面で見る' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }

  // Another language, and back to the list with Escape. The focus returns to the card
  await template.getByLabel('サイトの言語').selectOption('en');
  await expect(view.locator('.site-root')).toHaveAttribute('lang', 'en');
  await page.keyboard.press('Escape');
  await expect(template).toHaveCount(0);
  await expect(page).toHaveURL(home);
  await expect(page.getByRole('button', { name: '製品の発表の見本を開く' })).toBeFocused();

  // The address opens a template, and the back button closes it
  await openTemplate(page, 'お店と商品');
  await expect(page).toHaveURL(`${home}?template=shop`);
  await page.reload();
  const shop = page.getByRole('dialog', { name: 'お店と商品', exact: true });
  await expect(shop).toBeVisible();
  await shop.getByLabel('サイト名').fill('Kiln');
  await shop.getByRole('button', { name: 'サイトを作成' }).click();
  await page.waitForURL(/\/sites\/[^/]+$/);
  const studio = new Studio(page);
  await studio.ready();
  await expect(studio.preview.locator('.site-header')).toContainText('Kiln');

  // In the list, with the picture of the 3D from the start
  await page.goto(home);
  await expect(page.getByRole('heading', { name: 'サイト', level: 1 })).toBeVisible();
  await expect(thumb(page, 'Kiln').getByTestId('site-status')).toHaveText('下書き');
  await expect.poll(() => drawn(page, 'Kiln')).toBe(true);
  await expectNoHorizontalOverflow(page);
  await snap(page, 'site-list', { mobile: true });

  // Out of use and back. Nobody visits a draft, so nothing asks first
  await page.getByRole('button', { name: 'Kilnの操作' }).click();
  await page.getByRole('menuitem', { name: 'アーカイブ' }).click();
  const note = page.getByText('「Kiln」をアーカイブしました');
  await expect(note).toBeVisible();
  await expect(page.getByTestId('archived-sites')).toContainText('Kiln');
  await page.getByRole('status').getByRole('button', { name: '元に戻す' }).click();
  await expect(note).toHaveCount(0);
  await expect(thumb(page, 'Kiln')).toBeVisible();
  // Also from the list of what is out of use. The note about it goes with it
  await page.getByRole('button', { name: 'Kilnの操作' }).click();
  await page.getByRole('menuitem', { name: 'アーカイブ' }).click();
  await expect(note).toBeVisible();
  await page.locator('summary', { hasText: 'アーカイブしたサイト' }).click();
  await page.getByRole('button', { name: 'Kilnを元に戻す' }).click();
  await expect(thumb(page, 'Kiln')).toBeVisible();
  await expect(note).toHaveCount(0);
  await thumb(page, 'Kiln').getByRole('link').click();
  await page.waitForURL(/\/sites\/[^/]+$/);
});

test('a lost answer: asking again opens the site that is there, and no higher plan is needed', async ({
  page,
  request,
}) => {
  const { org } = await apiSignUp(request, 'Kiln 試験', { plan: 'free' });
  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto(`/app/${org.slug}/new`);
  const lose = await loseAnswers(page, '**/api/v1/orgs/*/sites');
  const open = page.getByRole('button', { name: '製品の発表の見本を開く' });
  const template = page.getByRole('dialog', { name: '製品の発表', exact: true });
  const create = template.getByRole('button', { name: 'サイトを作成' });
  await open.click();
  lose(1);
  await create.click();
  await expect(lostConnection(page)).toBeVisible();
  // Also for somebody who has closed the template meanwhile
  await page.keyboard.press('Escape');
  await expect(template).toHaveCount(0);
  await open.click();
  await create.click();
  await page.waitForURL(/\/sites\/[^/]+$/);
  await new Studio(page).ready();
  await page.goto(`/app/${org.slug}`);
  await expect(thumb(page, 'Kiln 試験')).toHaveCount(1);
});

test('a change of the 3D: the studio draws a new picture, for the list and for visitors', async ({
  page,
  request,
}) => {
  test.skip(test.info().project.name !== 'desktop', 'The same code draws on every width');
  test.setTimeout(120_000);
  // Without a graphics chip nothing is drawn, unless the page asks for a quality
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.dataset.voxigonQuality = 'low';
    });
  });
  const { org } = await apiSignUp(request, 'Kiln 試験');
  await page.context().addCookies((await request.storageState()).cookies);
  const api = `/api/v1/orgs/${org.id}/sites`;
  const created = await request.post(api, { data: { name: 'Kiln', template: 'event' } });
  const { site } = await created.json();
  const missing = async () =>
    (await (await request.get(`${api}/${site.id}/stills`)).json()).missing.length as number;
  expect(await missing()).toBe(0);

  const { revision, document } = await (await request.get(`${api}/${site.id}`)).json();
  const { id: pageId, scene } = document.pages[0];
  scene.camera.azimuth = (scene.camera.azimuth ?? 0) + 30;
  const edited = await request.post(`${api}/${site.id}/edits`, {
    data: { baseRevisionId: revision.id, ops: [{ op: 'set_scene', pageId, scene }] },
  });
  expect(edited.status(), await edited.text()).toBe(200);
  expect(await missing()).toBe(2);

  await page.goto(`/app/${org.slug}/sites/${site.id}`);
  await new Studio(page).ready();
  await expect.poll(missing, { timeout: 60_000 }).toBe(0);

  await page.goto(`/app/${org.slug}`);
  await expect.poll(() => drawn(page, 'Kiln')).toBe(true);
  await expect(thumb(page, 'Kiln').locator('.site-scene__poster img').first()).toHaveAttribute(
    'src',
    new RegExp(`${api}/${site.id}/stills/`),
  );
});

test.describe('the page of a draft', () => {
  test.use({ javaScriptEnabled: false });

  test('fits the screen below its bar and shows a picture until the 3D runs', async ({
    page,
    request,
  }) => {
    const { org } = await apiSignUp(request, 'Kiln 試験');
    await page.context().addCookies((await request.storageState()).cookies);
    const data = { name: 'Kiln', template: 'showroom' };
    const created = await request.post(`/api/v1/orgs/${org.id}/sites`, { data });
    const { site } = await created.json();

    await page.goto(`/preview/${org.slug}/${site.id}`);
    await expect(page.locator('.draft-bar')).toContainText('下書きのプレビュー（版1）');
    const picture = page.locator('.site-scene__poster img');
    await expect
      .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    await expectNoHorizontalOverflow(page);
    const stage = (await page.locator('.site-stage').boundingBox())!;
    const lower = stage.y + stage.height - page.viewportSize()!.height;
    expect(Math.abs(lower)).toBeLessThanOrEqual(1);
    // The subject has a room of its own: above the text on a phone, below it on a wide screen
    const text = (await page.locator('.site-stage .site-container').first().boundingBox())!;
    const room = (await picture.locator('xpath=ancestor::figure').boundingBox())!;
    const apart = room.y < text.y ? text.y - room.y - room.height : room.y - text.y - text.height;
    expect(apart).toBeGreaterThanOrEqual(-1);
  });

  test('has no picture of another look in a language with its own settings for the 3D', async ({
    page,
    request,
  }) => {
    const { org } = await apiSignUp(request, 'Kiln 試験');
    await page.context().addCookies((await request.storageState()).cookies);
    const site = await SiteApi.create(request, org.id, 'Kiln', { template: 'launch' });
    const { id } = (await site.draft()).document.pages[0]!;
    await site.edit([
      { op: 'update_meta', changes: { languages: [{ lang: 'en', publish: true }] } },
      {
        op: 'set_translations',
        lang: 'en',
        // Light, where the Japanese page is dark
        entries: { [`scene:${id}.background.color`]: { v: '#f4f1ea', s: 'approved', h: 'x' } },
      },
    ]);
    const draft = `/preview/${org.slug}/${site.siteId}`;
    const picture = page.locator('.site-scene__poster img');
    await page.goto(draft);
    await expect(picture).toHaveCount(1);
    await page.goto(`${draft}?lang=en`);
    await expect(picture).toHaveCount(0);
    // Its text is dark, and so must not stand on the dark picture of the other page
    await expect(page.locator('.site-scene').first()).toHaveCSS(
      'background-color',
      'rgb(244, 241, 234)',
    );
  });
});

test('an archived site at its old addresses says so, keeps its inquiries readable, and comes back', async ({
  page,
  request,
}) => {
  const { org } = await apiSignUp(request, 'Kiln 保管');
  await page.context().addCookies((await request.storageState()).cookies);
  const site = await SiteApi.create(request, org.id, 'Kiln');
  const base = `/app/${org.slug}/sites/${site.siteId}`;
  const api = `/api/v1/orgs/${org.id}/sites/${site.siteId}`;
  expect((await request.patch(api, { data: { archived: true } })).status()).toBe(200);

  // Bookmarks of the studio and of the pages that change the site: what is the matter, and the way back
  const restore = page.getByRole('button', { name: '元に戻す' });
  for (const address of [base, `${base}/publish`, `${base}/facts`, `${base}/extensions`]) {
    await page.goto(address);
    await expect(page.getByRole('heading', { name: 'Kiln', level: 1 })).toBeVisible();
    await expect(page.getByText('アーカイブ中は、編集も公開もできません')).toBeVisible();
    await expect(restore).toBeVisible();
    await expect(page.locator('.adm-alert')).toHaveCount(0);
  }
  await expectNoHorizontalOverflow(page);
  await snap(page, 'site-archived', { mobile: true });

  // What visitors have sent stays readable. Nothing is offered that the server would refuse
  await page.getByRole('link', { name: 'フォーム', exact: true }).click();
  await expect(page.getByRole('heading', { name: '受信一覧' })).toBeVisible();
  const receiving = page.getByRole('region', { name: '受信設定' });
  await expect(receiving).toHaveCount(0);
  await expect(restore).toHaveCount(0);
  const figures = page.getByTestId('analytics-card');
  const measuring = figures.getByRole('radio');
  await page.getByRole('link', { name: '成果', exact: true }).click();
  await expect(figures).toBeVisible();
  await expect(figures).toContainText('アーカイブ中のサイトは計測しません');
  await expect(measuring).toHaveCount(0);

  // A tab that is still open hears the reason from the server
  const refused = await request.get(`${api}/publish-settings`);
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toMatchObject({ error: { code: 'site_archived' } });

  await page.getByRole('link', { name: '公開', exact: true }).click();
  await restore.click();
  await expect(page.getByRole('link', { name: '制作スタジオを開く' })).toBeVisible();
  await expect(page.getByText('アーカイブ中は、編集も公開もできません')).toHaveCount(0);
  await page.goto(`${base}/insights`);
  await expect(measuring.first()).toBeVisible();
  await page.goto(`${base}/forms`);
  await expect(receiving).toBeVisible();
  await page.goto(base);
  await new Studio(page).ready();
});

test('an archived site can be cut off from its domains, its shares and its extensions', async ({
  page,
  request,
}) => {
  const { org } = await apiSignUp(request, 'Kiln 接続');
  await page.context().addCookies((await request.storageState()).cookies);
  const site = await SiteApi.create(request, org.id, 'Kiln');
  const base = `/app/${org.slug}/sites/${site.siteId}`;
  const api = `/api/v1/orgs/${org.id}/sites/${site.siteId}`;
  const rand = Math.random().toString(36).slice(2, 8);
  const [main, other] = ['www', 'shop'].map((n) => `${n}-${rand}.example.com`) as [string, string];
  await withE2eDb(async (c) => {
    for (const [i, hostname] of [main, other].entries())
      await c.query(
        `insert into site_domains (org_id, site_id, hostname, verification_token, status, cert_status, is_primary)
         values ($1, $2, $3, $4, 'active', 'issued', $5)`,
        [org.id, site.siteId, hostname, `voxigon-verify-${hostname}`, i === 0],
      );
  });
  const share = await request.post(`${api}/shares`, {
    data: { label: '確認用', emails: ['client@example.com'] },
  });
  expect(share.status(), await share.text()).toBe(201);
  const catalog = await request.get(`${api}/extensions/catalog`);
  const slack = ((await catalog.json()).extensions as { extensionId: string; slug: string }[]).find(
    (e) => e.slug === 'voxigon.slack-notify',
  )!;
  const installed = await request.post(`${api}/extensions`, {
    data: {
      extensionId: slack.extensionId,
      acceptedPermissions: ['forms.read'],
      settings: { webhookUrl: 'https://hooks.slack.com/services/T000/B000/xyz' },
    },
  });
  expect(installed.status(), await installed.text()).toBe(200);
  expect((await request.patch(api, { data: { archived: true } })).status()).toBe(200);

  await page.goto(`${base}/publish`);
  const domains = page.getByRole('region', { name: '独自ドメイン' });
  await expect(domains.getByRole('listitem')).toHaveCount(2);
  const shares = page.getByRole('region', { name: '限定共有' });
  await expect(shares.getByRole('listitem')).toContainText('client@example.com');
  await expectNoHorizontalOverflow(page);
  await snap(page, 'site-archived-ties', { mobile: true });
  await domains
    .getByRole('listitem')
    .filter({ hasText: main })
    .getByRole('button', { name: '外す' })
    .click();
  const remove = page.getByRole('dialog', { name: `${main}を外しますか？` });
  await expect(remove).toContainText('サイトを元に戻しても、このドメインでは開けません。');
  await expect(remove).toContainText(`主ドメインは${other}に変わります。`);
  await remove.getByRole('button', { name: '外す' }).click();
  await expect(domains.getByRole('status')).toHaveText(
    `${main}を外しました。主ドメインは${other}に変わりました。`,
  );
  await expect(domains.getByRole('listitem')).toHaveCount(1);
  await expect(domains.getByRole('listitem')).toContainText('主ドメイン');

  // What was said stays when the last one has gone
  await shares.getByRole('button', { name: '共有を取り消す' }).click();
  const revoke = page.getByRole('dialog', { name: '「確認用」の共有を取り消しますか？' });
  await revoke.getByRole('button', { name: '共有を取り消す' }).click();
  await expect(shares.getByRole('status')).toHaveText('共有を取り消しました');
  await expect(shares.getByRole('listitem')).toHaveCount(0);

  await page.getByRole('link', { name: '拡張', exact: true }).click();
  const extensions = page.getByRole('region', { name: '導入済みの拡張' });
  await expect(extensions.getByRole('listitem')).toContainText('Slackに問い合わせを通知');
  await extensions.getByRole('button', { name: '削除' }).click();
  const uninstall = page.getByRole('dialog', {
    name: '「Slackに問い合わせを通知」を削除しますか？',
  });
  await uninstall.getByRole('button', { name: '削除' }).click();
  await expect(extensions.getByRole('status')).toHaveText(
    '「Slackに問い合わせを通知」を削除しました',
  );
  await page.reload();
  await expect(page.getByRole('button', { name: '元に戻す' })).toBeVisible();
  await expect(extensions).toHaveCount(0);
});
