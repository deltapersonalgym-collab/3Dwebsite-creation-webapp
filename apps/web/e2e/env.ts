import path from 'node:path';
import { FAKE_PRICES } from '../test/fake-stripe';

/**
 * E2E の環境（playwright.config.ts・管理コマンドの呼び出しで共通）。
 * 決済は試験用の決済サービス（test/fake-stripe.ts）につなぐ。鍵・価格IDは試験用の値で、本物の決済サービスには届かない。
 */

/**
 * Slot of this run. Every slot has its own ports, database and storage, so that several runs can go
 * side by side (scripts/e2e-parallel.mjs). Slot 0 keeps the original ports.
 */
export const E2E_SLOT = Number(process.env.E2E_SLOT ?? 0);
const slotName = E2E_SLOT ? `_s${E2E_SLOT}` : '';

export const E2E_PORT = Number(process.env.E2E_PORT ?? 3100 + E2E_SLOT * 10);
export const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;
/** A second server with AI_DRIVER=none (e2e/without-ai.spec.ts starts it). The port between is the worker's */
export const WITHOUT_AI_PORT = E2E_PORT + 2;
export const E2E_DATABASE_URL =
  (process.env.E2E_DATABASE_URL ?? 'postgres://mirai:mirai@localhost:5432/mirai_e2e') + slotName;
/** 試験用の決済サービス（test/fake-stripe.ts）。e2e/billing.spec.ts から操作する */
export const FAKE_STRIPE_PORT = 12111 + E2E_SLOT * 10;
export const FAKE_STRIPE_URL = `http://127.0.0.1:${FAKE_STRIPE_PORT}`;
/** 独自ドメインの所有確認に使う手元の DNS（e2e/fake-dns-server.ts） */
export const FAKE_DNS_PORT = 5391 + E2E_SLOT * 100; // steps of 10 would land on PostgreSQL's 5432
export const FAKE_DNS_CONTROL_PORT = FAKE_DNS_PORT + 1;
/** 試験用の CRM（test/fake-crm.ts） */
export const FAKE_CRM_PORT = 4010 + E2E_SLOT * 100;
/** サンプル拡張（examples/sample-extension）。e2e/extensions.spec.ts が起動する */
export const SAMPLE_EXTENSION_PORT = 4020 + E2E_SLOT * 100;
export const E2E_STRIPE_WEBHOOK_SECRET = 'whsec_e2e_only_0123456789abcdef';

export const E2E_ENV = {
  APP_ENV: 'test',
  APP_BASE_URL: E2E_BASE_URL,
  SESSION_SECRET: 'test-only-secret-0123456789abcdef0123456789',
  DATABASE_URL: E2E_DATABASE_URL,
  STORAGE_LOCAL_DIR: `/tmp/mirai-e2e-storage${slotName}`,
  // As in the image. The web server runs in another directory than the worker
  FONTS_DIR: path.resolve('dist/fonts'),
  LOG_LEVEL: 'warn',
  SITES_BASE_DOMAIN: 'sites.localhost',
  BILLING_DRIVER: 'stripe',
  STRIPE_SECRET_KEY: 'sk_test_e2e_only',
  STRIPE_WEBHOOK_SECRET: E2E_STRIPE_WEBHOOK_SECRET,
  STRIPE_PRICE_PERSONAL_MONTHLY: FAKE_PRICES.personal.month,
  STRIPE_PRICE_PERSONAL_YEARLY: FAKE_PRICES.personal.year,
  STRIPE_PRICE_TEAM_MONTHLY: FAKE_PRICES.team.month,
  STRIPE_PRICE_TEAM_YEARLY: FAKE_PRICES.team.year,
  STRIPE_API_BASE: FAKE_STRIPE_URL,
  // D-13：利用者ごとの無料の AI の枠（試験用の明示の値。本番の金額は P1 の計測の後に決める）。
  // E2E の模擬の推論は単価 0 円のため、枠を使い切った状態の画面は e2e/d13-ai-admission.spec.ts で利用の記録を入れて作る
  AI_FREE_ALLOWANCE_YEN: '100',
  // 無料の枠の1回の依頼に確保する額（再試行を含む上限）。試験用の明示の値
  AI_FREE_RUN_MAX_YEN: '40',
};
