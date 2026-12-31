import type { AppConfig } from '../config';
import { HANDLED_STRIPE_EVENTS } from '../billing/events';
import { LIST_PRICES_JPY } from '../billing/list-prices';
import { PLANS, type BillingInterval, type PaidPlanKey } from '../billing/plans';
import { priceProblem } from '../billing/prices';
import { WEBHOOK_PATH } from '../billing/setup';
import { StripeApiError, StripeClient, type StripePrice } from '../billing/stripe';
import { TIMEOUT_MS } from './services';
import type { Add } from './report';

const SETUP = 'billing setup';

/** What the app needs at Stripe, read with the key of the app itself */
export async function checkBilling(add: Add, config: AppConfig, doFetch: typeof fetch) {
  if (config.BILLING_DRIVER !== 'stripe')
    return add('info', '契約', '契約を管理しません（すべての組織を上限なしで扱います）');
  const key = config.STRIPE_SECRET_KEY;
  if (!key) return;
  const client = new StripeClient({
    secretKey: key,
    apiBase: config.STRIPE_API_BASE,
    fetchImpl: doFetch,
    timeoutMs: TIMEOUT_MS,
  });
  const said = (err: unknown) => {
    if (!(err instanceof StripeApiError)) throw err;
    return `${err.message.replaceAll(key, '（鍵）')}${err.status ? `：${err.status}` : ''}`;
  };
  const denied = (err: unknown) => err instanceof StripeApiError && err.status === 403;

  const prices: [PaidPlanKey, BillingInterval, string | undefined][] = [
    ['personal', 'month', config.STRIPE_PRICE_PERSONAL_MONTHLY],
    ['personal', 'year', config.STRIPE_PRICE_PERSONAL_YEARLY],
    ['team', 'month', config.STRIPE_PRICE_TEAM_MONTHLY],
    ['team', 'year', config.STRIPE_PRICE_TEAM_YEARLY],
  ];
  for (const [plan, interval, id] of prices) {
    const name = `${PLANS[plan].name} ${interval === 'year' ? '年払い' : '月払い'}`;
    if (!id) {
      if (interval === 'year') add('info', name, '価格の ID がないため、画面に出しません');
      continue;
    }
    let price: StripePrice;
    try {
      price = await client.request<StripePrice>('GET', `/v1/prices/${encodeURIComponent(id)}`);
    } catch (err) {
      const refused = err instanceof StripeApiError && (err.status === 401 || err.status === 0);
      add(
        'error',
        refused ? '接続' : name,
        refused
          ? `Stripe を使えません。STRIPE_SECRET_KEY を確かめてください（${said(err)}）`
          : `価格を読めません。${SETUP} が表示した ID と同じか、鍵に権限があるかを確かめてください（${said(err)}）`,
      );
      // Without a working key every other request fails in the same way
      if (refused) return;
      continue;
    }
    const problem = priceProblem(price, interval);
    if (problem) {
      add('error', name, `この価格では申し込めません（${problem}）。${SETUP} で作り直してください`);
      continue;
    }
    const amount = `${price.unit_amount!.toLocaleString('ja-JP')}円`;
    const list = LIST_PRICES_JPY[plan][interval];
    if (price.tax_behavior !== 'inclusive')
      add('warn', name, `${amount}。税込の価格になっていません。${SETUP} --apply で直せます`);
    else if (price.unit_amount !== list)
      add(
        'warn',
        name,
        `${amount}（税込）。コードの一覧（${list.toLocaleString('ja-JP')}円）と違います。画面にも請求にも Stripe の金額を使います`,
      );
    else add('ok', name, `${amount}（税込）`);
  }

  await checkPortal(add, config, client, said);
  await checkPayments(add, client, said, denied);
  await checkTaxRate(add, config, client, said, denied);
  await checkWebhook(add, config, client, said, denied);
}

type Said = (err: unknown) => string;

async function checkPortal(add: Add, config: AppConfig, client: StripeClient, said: Said) {
  const id = config.STRIPE_PORTAL_CONFIGURATION;
  const name = 'カスタマーポータル';
  if (!id) return add('info', name, 'アカウントの既定の設定を使います');
  try {
    const portal = await client.request<{ active: boolean }>(
      'GET',
      `/v1/billing_portal/configurations/${encodeURIComponent(id)}`,
    );
    if (portal.active) add('ok', name, '支払い方法と請求書の画面を開けます');
    else add('error', name, `この設定は止められています。${SETUP} --apply で作り直してください`);
  } catch (err) {
    add('error', name, `設定を読めません（${said(err)}）`);
  }
}

/** Without these the invoices are copied without what was refunded, and only the log says so */
async function checkPayments(
  add: Add,
  client: StripeClient,
  said: Said,
  denied: (err: unknown) => boolean,
) {
  const name = '返金';
  try {
    await client.request('GET', '/v1/invoices', { limit: 1, expand: ['data.payments'] });
    await client.request('GET', '/v1/charges', { limit: 1 });
    add('ok', name, '返金した額を請求書に出せます');
  } catch (err) {
    const advice = denied(err) ? '。鍵に権限があるかを確かめてください' : '';
    add(
      'error',
      name,
      `支払いを読めないため、返金した額を請求書に出せません${advice}（${said(err)}）`,
    );
  }
}

async function checkTaxRate(
  add: Add,
  config: AppConfig,
  client: StripeClient,
  said: Said,
  denied: (err: unknown) => boolean,
) {
  const id = config.STRIPE_TAX_RATE_ID;
  const name = '消費税';
  if (!id)
    return add(
      'warn',
      name,
      'STRIPE_TAX_RATE_ID がないため、請求書に消費税の内訳が出ません（docs/OPERATIONS.md 13章）',
    );
  try {
    const rate = await client.request<{ active: boolean; inclusive: boolean; percentage: number }>(
      'GET',
      `/v1/tax_rates/${encodeURIComponent(id)}`,
    );
    if (rate.active && rate.inclusive)
      add('ok', name, `請求書に内訳が出ます（${rate.percentage}%・内税）`);
    else
      add(
        'error',
        name,
        'この税率は、内税（Inclusive）で有効なものではありません。税率を作り直してください',
      );
  } catch (err) {
    if (denied(err)) add('info', name, 'アプリの鍵では税率を読めないため、確かめていません');
    else add('error', name, `税率を読めません（${said(err)}）`);
  }
}

async function checkWebhook(
  add: Add,
  config: AppConfig,
  client: StripeClient,
  said: Said,
  denied: (err: unknown) => boolean,
) {
  const url = `${new URL(config.APP_BASE_URL).origin}${WEBHOOK_PATH}`;
  const name = 'Webhook';
  try {
    const all = await client.listAll<{
      id: string;
      url: string;
      status: string;
      enabled_events: string[];
    }>('/v1/webhook_endpoints');
    const mine = all.filter((e) => e.url === url);
    const wanted = [...HANDLED_STRIPE_EVENTS];
    const receives = (e: { status: string; enabled_events: string[] }) =>
      e.status === 'enabled' &&
      (e.enabled_events.includes('*') || wanted.every((w) => e.enabled_events.includes(w)));
    if (mine.length === 0)
      add('error', name, `${url} への通知がありません。${SETUP} --apply で作ってください`);
    else if (!mine.some(receives))
      add('error', name, `止まっているか、受け取る種類が足りません。${SETUP} --apply で直せます`);
    else if (mine.length > 1)
      add('warn', name, `同じ宛先が ${mine.length} 件あります。使わないほうを削除してください`);
    else add('ok', name, `支払いと契約の変化が ${url} に届きます`);
  } catch (err) {
    if (denied(err))
      add(
        'info',
        name,
        `アプリの鍵では通知の設定を読めません。設定用の鍵で ${SETUP} を実行し、「変更なし」と出れば合っています`,
      );
    else add('error', name, `通知の設定を読めません（${said(err)}）`);
  }
}
