import { expect, test } from '@playwright/test';

test('未ログインで管理画面を開くと、voxigon の名前・ロゴのログイン画面を日本語で表示する', async ({
  page,
}) => {
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login/);
  await expect(page).toHaveTitle(/voxigon/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('img', { name: 'voxigon' }).first()).toBeVisible();
  // ファビコン
  expect((await page.request.get('/favicon.ico')).status()).toBe(200);
  expect((await page.request.get('/icon.svg')).status()).toBe(200);
});

test('稼働確認APIが全項目 ok を返す', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.checks).toEqual({
    database: 'ok',
    migrations: 'ok',
    storage: 'ok',
    tenantIsolation: 'ok',
    encryptionKey: 'ok',
  });
  expect(res.headers()['cache-control']).toContain('no-store');
});

test('a page gets the scripts again that did not arrive, without being loaded anew', async ({
  page,
}) => {
  const lost = new Set<string>();
  const scripts = /\/_next\/static\/chunks\/.+\.js$/;
  await page.route(scripts, async (route) => {
    const url = route.request().url();
    if (lost.has(url)) return route.continue();
    lost.add(url);
    return route.abort();
  });
  await page.goto('/login');
  const submit = page.locator('form [type=submit]');
  await expect(submit).toBeEnabled({ timeout: 15_000 });
  expect(lost.size).toBeGreaterThan(3);
  // Safari would keep on losing them
  await page.unroute(scripts);
  await page.reload();
  await expect(submit).toBeEnabled();
});
