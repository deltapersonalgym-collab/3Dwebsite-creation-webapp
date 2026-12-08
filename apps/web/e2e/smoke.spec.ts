import { expect, test } from '@playwright/test';

test('トップページが日本語で表示される', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/近未来のWordPress/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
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
