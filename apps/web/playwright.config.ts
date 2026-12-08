import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${PORT}`;
const databaseUrl =
  process.env.E2E_DATABASE_URL ?? 'postgres://mirai:mirai@localhost:5432/mirai_e2e';
/** 独自ドメインの所有確認に使う手元の DNS（e2e/fake-dns-server.ts） */
const FAKE_DNS_PORT = 5391;
const FAKE_DNS_CONTROL_PORT = 5392;
/** 試験用の CRM（test/fake-crm.ts）。e2e/growth.spec.ts と同じ番号 */
const FAKE_CRM_PORT = 4010;
/** 公開ジョブの試験用の待ち時間（作成中の表示・中止を確かめるため。本番では 0） */
const PUBLISH_STEP_DELAY_MS = '700';
const shared = {
  APP_ENV: 'test',
  APP_BASE_URL: baseURL,
  SESSION_SECRET: 'test-only-secret-0123456789abcdef0123456789',
  DATABASE_URL: databaseUrl,
  STORAGE_LOCAL_DIR: '/tmp/mirai-e2e-storage',
  LOG_LEVEL: 'warn',
  SITES_BASE_DOMAIN: 'sites.localhost',
  DNS_SERVERS: `127.0.0.1:${FAKE_DNS_PORT}`,
};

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
        // 証跡の画面記録（E2E_SHOTS）のときは高精細で描く
        ...(process.env.E2E_SHOTS ? { deviceScaleFactor: 2 } : {}),
      },
    },
    {
      name: 'mobile-390',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        isMobile: false,
        extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.20' },
        ...(process.env.E2E_SHOTS ? { deviceScaleFactor: 2 } : {}),
      },
    },
  ],
  webServer: [
    {
      // フォームの CRM 連携（Webhook）の受け手。記録は GET /_requests、応答の変更は POST /_respond
      command: `pnpm exec tsx test/fake-crm.ts ${FAKE_CRM_PORT}`,
      url: `http://127.0.0.1:${FAKE_CRM_PORT}/_requests`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: 'pnpm exec tsx e2e/fake-dns-server.ts',
      url: `http://127.0.0.1:${FAKE_DNS_CONTROL_PORT}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        FAKE_DNS_PORT: String(FAKE_DNS_PORT),
        FAKE_DNS_CONTROL_PORT: String(FAKE_DNS_CONTROL_PORT),
      },
    },
    {
      // AI生成・メール送信・公開などのジョブを処理するワーカー（模擬AI。待ち時間を短くして状態表示も確かめる）
      command: 'node dist/worker.mjs',
      url: `http://127.0.0.1:${PORT + 1}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ...shared,
        PUBLISH_STEP_DELAY_MS,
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
        ...shared,
        PORT: String(PORT),
        // 本番（Dockerfile）と同じく全インターフェースで待ち受ける。127.0.0.1 は起動時に拒否される
        HOSTNAME: '0.0.0.0',
      },
    },
  ],
});
