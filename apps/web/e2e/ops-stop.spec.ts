import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectAccessible } from './axe';
import {
  adminCli,
  apiSignUp,
  expectNoHorizontalOverflow,
  fetchSite,
  ownAddress,
  PASSWORD,
  SiteApi,
  snap,
  uniqueEmail,
} from './helpers';

// Somebody has reported a page (terms of use, 「利用の停止」). The operator finds it by its address, stops the site or the
// account with a reason, and lifts the stop again. The visitor and the customer see each step

test.use(ownAddress(48, 49));

const REASON = '他社になりすましたログイン画面があるため';
const rand = () => Math.random().toString(36).slice(2, 8);

/** A customer who is logged in on `page` and has a site online */
async function customer(page: Page) {
  const email = uniqueEmail('customer');
  const { org } = await apiSignUp(page.request, `通報の確認 ${rand()}`, { email });
  const site = await SiteApi.create(page.request, org.id, '陶房');
  const publications = `/api/v1/orgs/${org.id}/sites/${site.siteId}/publications`;
  const asked = await page.request.post(publications, {
    data: { requestId: `e2e_${rand()}${rand()}`, revisionId: site.head },
  });
  expect(asked.status(), await asked.text()).toBe(202);
  const { publication } = await asked.json();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`${publications}/${publication.id}`)).json()).publication
          .status,
      { timeout: 30_000 },
    )
    .toBe('succeeded');
  const studio = `/app/${org.slug}/sites/${site.siteId}`;
  await page.goto(`${studio}/publish`);
  const url = (await page.getByTestId('public-url').getAttribute('href'))!;
  return { email, org, siteId: site.siteId, publish: `${studio}/publish`, url };
}

/** The page of the organization that has the reported address, as an operator opens it */
async function lookUp(browser: Browser, address: string, slug: string) {
  const context = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  const email = uniqueEmail('operator');
  await apiSignUp(context.request, `運営 ${rand()}`, { email, plan: 'free' });
  adminCli(['operator', 'grant', email]);
  const ops = await context.newPage();
  await ops.goto('/ops/customers');
  await ops.getByRole('searchbox').fill(address);
  await ops.getByRole('button', { name: '探す' }).click();
  const row = ops.getByTestId(`customer-${slug}`);
  await expect(ops.locator('tbody tr')).toHaveCount(1);
  if (address.startsWith('http')) await expect(row).toContainText('このアドレスのサイト：陶房');
  await row.getByRole('link').first().click();
  await expect(ops.getByRole('heading', { name: 'メンバー' })).toBeVisible();
  return { ops, close: () => context.close() };
}

const statusOf = (url: string) => async () => (await fetchSite(url)).status;

test('a reported site is found by its address, closed with a reason, and opened again', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const shop = await customer(page);
  await expect.poll(statusOf(shop.url), { timeout: 15_000 }).toBe(200);
  const { ops, close } = await lookUp(browser, `${shop.url}login?ref=mail`, shop.org.slug);
  try {
    const row = ops.getByTestId(`ops-site-${shop.siteId}`);
    await expect(row).toContainText('公開中');
    await expect(row.getByRole('link', { name: shop.url })).toHaveAttribute('href', shop.url);
    await expectNoHorizontalOverflow(ops);

    // Without a reason nothing happens, and leaving the dialog changes nothing
    const stop = row.getByRole('button', { name: '公開を止める' });
    await stop.click();
    const dialog = ops.getByRole('dialog', { name: '「陶房」の公開を止めますか？' });
    await expect(dialog.getByLabel(/停止する理由/)).toBeFocused();
    await expectAccessible(ops);
    await snap(ops, 'ops-stop-site', { mobile: true });
    await dialog.getByLabel(/停止する理由/).fill('　');
    await dialog.getByRole('button', { name: '公開を止める' }).click();
    await expect(dialog.getByRole('alert')).toContainText('停止する理由を書いてください');
    await dialog.getByRole('button', { name: 'キャンセル' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText('公開中');

    await stop.click();
    await dialog.getByLabel(/停止する理由/).fill(REASON);
    await dialog.getByRole('button', { name: '公開を止める' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(ops.getByRole('status')).toContainText('「陶房」の公開を止めました');
    await expect(row).toContainText('停止中');
    await expect(row).toContainText(REASON);
    await snap(ops, 'ops-stopped-site', { mobile: true });

    // The visitor
    await expect.poll(statusOf(shop.url), { timeout: 15_000 }).toBe(410);
    const visit = await browser.newContext({ locale: 'ja-JP' });
    const visitor = await visit.newPage();
    await visitor.goto(shop.url);
    await expect(visitor.getByRole('heading')).toHaveText('このサイトは現在ご覧いただけません');
    await expect(visitor.locator('body')).not.toContainText(REASON);
    await visit.close();

    // The customer: the card, then the page with the reason in the place of the button
    await page.goto(`/app/${shop.org.slug}`);
    await expect(page.locator('[data-status="suspended"]')).toContainText('運営者が公開を停止');
    await page.goto(shop.publish);
    const why = page.getByTestId('site-stopped');
    await expect(why).toContainText(REASON);
    await expect(page.getByRole('button', { name: '公開する', exact: true })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectAccessible(page);
    await snap(page, 'publish-stopped', { mobile: true, fullPage: true });
    await why.getByRole('link', { name: '問い合わせ' }).click();
    await expect(page).toHaveURL(new RegExp(`/app/${shop.org.slug}/support`));

    // The archive is no way around the stop, and does not promise one
    const api = `/api/v1/orgs/${shop.org.id}/sites/${shop.siteId}`;
    expect((await page.request.patch(api, { data: { archived: true } })).status()).toBe(200);
    await page.goto(shop.publish);
    await expect(page.getByText('元に戻してもページは表示されません')).toBeVisible();
    await page.getByRole('button', { name: '元に戻す' }).click();
    await expect(why).toContainText(REASON);
    expect(await statusOf(shop.url)()).toBe(410);

    await row.getByRole('button', { name: '停止を解除' }).click();
    await ops.getByRole('dialog').getByRole('button', { name: '解除する' }).click();
    await expect(ops.getByRole('status')).toContainText('「陶房」の停止を解除しました');
    await expect(row).toContainText('公開中');
    await expect.poll(statusOf(shop.url), { timeout: 15_000 }).toBe(200);
    await page.goto(shop.publish);
    await expect(page.getByRole('button', { name: '公開する', exact: true })).toBeVisible();

    // The history tells the customer what the operator did, and not who the operator is
    await page.goto(`/app/${shop.org.slug}/audit`);
    await page.getByLabel('担当者').selectOption({ label: '運営チーム' });
    const history = page.getByTestId('audit-table');
    await expect(history).not.toContainText('試験 太郎');
    for (const action of ['運営者がサイトの公開を停止', '運営者がサイトの停止を解除'])
      await expect(history.getByRole('row').filter({ hasText: action })).toContainText(
        '運営チーム',
      );
    await expect(history).not.toContainText('@');
  } finally {
    await close();
  }
});

test('an account is stopped from the page of its organization, and its site stays online', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const shop = await customer(page);
  // By the mail address this time
  const { ops, close } = await lookUp(browser, shop.email, shop.org.slug);
  const logIn = async () => {
    await page.goto('/login');
    await page.getByLabel('メールアドレス').fill(shop.email);
    await page.getByLabel('パスワード').fill(PASSWORD);
    await page.getByRole('button', { name: 'ログイン' }).click();
  };
  try {
    const row = ops.locator('[data-testid^="ops-member-"]').filter({ hasText: shop.email });
    await expect(row).toContainText('所有者');
    await row.getByRole('button', { name: 'アカウントを止める' }).click();
    const dialog = ops.getByRole('dialog');
    await dialog.getByLabel(/停止する理由/).fill(REASON);
    await dialog.getByRole('button', { name: 'アカウントを止める' }).click();
    await expect(ops.getByRole('status')).toContainText('アカウントを止めました');
    await expect(row).toContainText('停止中');
    await expect(ops.getByTestId(`ops-site-${shop.siteId}`)).toContainText('公開中');
    expect(await statusOf(shop.url)()).toBe(200);

    // Logged out at once, and the login page says no more than for a wrong password
    await page.goto(`/app/${shop.org.slug}`);
    await expect(page).toHaveURL(/\/login/);
    await logIn();
    const refused = 'メールアドレスまたはパスワードが正しくありません';
    await expect(page.getByRole('alert').filter({ hasText: refused })).toBeVisible();

    await row.getByRole('button', { name: '停止を解除' }).click();
    await ops.getByRole('dialog').getByRole('button', { name: '解除する' }).click();
    await expect(ops.getByRole('status')).toContainText('停止を解除しました');
    await logIn();
    await expect(page).toHaveURL(new RegExp(`/app/${shop.org.slug}`));
  } finally {
    await close();
  }
});
