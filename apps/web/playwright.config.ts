import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${PORT}`;
const databaseUrl =
  process.env.E2E_DATABASE_URL ?? 'postgres://mirai:mirai@localhost:5432/mirai_e2e';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'mobile-390',
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: false },
    },
  ],
  webServer: [
    {
      command: 'node .next/standalone/apps/web/server.js',
      url: `${baseURL}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        APP_ENV: 'test',
        PORT: String(PORT),
        HOSTNAME: '127.0.0.1',
        SESSION_SECRET: 'test-only-secret-0123456789abcdef0123456789',
        DATABASE_URL: databaseUrl,
        STORAGE_LOCAL_DIR: '/tmp/mirai-e2e-storage',
        LOG_LEVEL: 'warn',
      },
    },
  ],
});
