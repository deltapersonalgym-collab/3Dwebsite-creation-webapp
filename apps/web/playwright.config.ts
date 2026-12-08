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
  // 端末ごとに別の利用者IP（文書用アドレス）を名乗り、回数制限を端末ごとに数える。
  // サーバーは x-forwarded-for の右端（直前のプロキシ＝ここでは試験の値）を採用する。
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.10' },
      },
    },
    {
      name: 'mobile-390',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        isMobile: false,
        extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.20' },
      },
    },
  ],
  webServer: [
    {
      // AI生成・メール送信などのジョブを処理するワーカー（模擬AI。待ち時間を短くして状態表示も確かめる）
      command: 'node dist/worker.mjs',
      url: `http://127.0.0.1:${PORT + 1}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        APP_ENV: 'test',
        SESSION_SECRET: 'test-only-secret-0123456789abcdef0123456789',
        DATABASE_URL: databaseUrl,
        STORAGE_LOCAL_DIR: '/tmp/mirai-e2e-storage',
        LOG_LEVEL: 'warn',
        WORKER_HEALTH_PORT: String(PORT + 1),
        WORKER_POLL_INTERVAL_MS: '200',
        AI_DRIVER: 'simulated',
        AI_SIM_LATENCY_MS: '800',
      },
    },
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
