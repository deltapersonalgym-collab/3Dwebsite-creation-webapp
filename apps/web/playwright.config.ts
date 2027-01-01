import { defineConfig, devices } from '@playwright/test';
import {
  E2E_BASE_URL,
  E2E_ENV,
  E2E_PORT,
  E2E_SLOT,
  E2E_STRIPE_WEBHOOK_SECRET,
  FAKE_CRM_PORT,
  FAKE_DNS_CONTROL_PORT,
  FAKE_DNS_PORT,
  FAKE_STRIPE_PORT,
  FAKE_STRIPE_URL,
} from './e2e/env';

const PORT = E2E_PORT;
const baseURL = E2E_BASE_URL;
/** 公開ジョブの試験用の待ち時間（作成中の表示・中止を確かめるため。本番では 0） */
const PUBLISH_STEP_DELAY_MS = '700';
const PERF_SPEC = /perf\.spec\.ts$/;
/**
 * The engine: "firefox" or "webkit" (Safari) instead of Chromium. The projects keep their names, because the
 * tests ask for them. What only Chromium's tools can do is skipped there.
 */
const ENGINE = process.env.E2E_BROWSER || 'chromium';
const BROWSERS: Record<string, object> = {
  chromium: devices['Desktop Chrome'],
  firefox: {
    ...devices['Desktop Firefox'],
    // Without a screen Firefox has no 3D at all. xvfb-run gives it one
    headless: !process.env.DISPLAY,
    // The machines of the tests have no graphics chip
    launchOptions: { firefoxUserPrefs: { 'webgl.force-enabled': true } },
  },
  webkit: { ...devices['Desktop Safari'], deviceScaleFactor: 1 },
};
const browser = BROWSERS[ENGINE];
if (!browser) throw new Error(`E2E_BROWSER: ${Object.keys(BROWSERS).join(', ')}`);
const shared = {
  ...E2E_ENV,
  DNS_SERVERS: `127.0.0.1:${FAKE_DNS_PORT}`,
};

export default defineConfig({
  testDir: './e2e',
  // 並べて流すとき（E2E_SLOT）に、互いの出力を消さないように分ける
  outputDir: E2E_SLOT ? `test-results/slot-${E2E_SLOT}` : 'test-results',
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
      testIgnore: PERF_SPEC,
      use: {
        ...browser,
        extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.10' },
        // 証跡の画面記録（E2E_SHOTS）のときは高精細で描く
        ...(process.env.E2E_SHOTS ? { deviceScaleFactor: 2 } : {}),
      },
    },
    {
      name: 'mobile-390',
      testIgnore: PERF_SPEC,
      use: {
        ...browser,
        viewport: { width: 390, height: 844 },
        isMobile: false,
        extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.20' },
        ...(process.env.E2E_SHOTS ? { deviceScaleFactor: 2 } : {}),
      },
    },
    // R11 の性能の計測（M10）。時間がかかるため E2E_PERF=1 のときだけ。端末の条件は spec の中で設定する
    ...(process.env.E2E_PERF
      ? [{ name: 'perf', testMatch: PERF_SPEC, use: { ...devices['Desktop Chrome'] } }]
      : []),
  ],
  webServer: [
    {
      // 試験用の決済サービス（M08）。決済画面・管理画面・API・署名付きの通知（Webhook）を手元で再現する
      command: `pnpm exec tsx test/fake-stripe.ts ${FAKE_STRIPE_PORT}`,
      url: `${FAKE_STRIPE_URL}/_control/state`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        FAKE_STRIPE_WEBHOOK_URL: `${baseURL}/api/v1/billing/stripe/webhook`,
        FAKE_STRIPE_WEBHOOK_SECRET: E2E_STRIPE_WEBHOOK_SECRET,
      },
    },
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
        // P1 の手順で同じ画面の試験を通す（E2E_AI_PIPELINE=p1。既定は監査済みの p0）
        AI_PIPELINE: process.env.E2E_AI_PIPELINE === 'p1' ? 'p1' : 'p0',
        AI_DRAFT: process.env.E2E_AI_PIPELINE === 'p1' ? 'pipeline' : 'design',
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
