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
