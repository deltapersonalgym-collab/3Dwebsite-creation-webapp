import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeStripe } from '../../../test/fake-stripe';
import { getConfig, resetConfigForTests } from '../config';
import { HANDLED_STRIPE_EVENTS } from './events';
import { getPlanPrices, resetPriceCacheForTests } from './prices';
import { runBillingSetup } from './setup';
import { STRIPE_API_VERSION } from './stripe';

const KEY = 'sk_test_setup_0123456789abcdef';
const BASE = 'https://staging.example.test';
const ENDPOINT = `${BASE}/api/v1/billing/stripe/webhook`;

let fake: FakeStripe;
let env: Record<string, string>;
beforeEach(async () => {
  fake = new FakeStripe(null, { empty: true });
  await fake.start();
  env = {
    APP_ENV: 'staging',
    APP_BASE_URL: BASE,
    STRIPE_SECRET_KEY: KEY,
    STRIPE_API_BASE: fake.url,
  };
});
afterEach(() => fake.stop());

const writes = () => fake.apiCalls.filter((c) => c.method !== 'GET');
const counts = () => ({
  products: fake.products.size,
  prices: fake.prices.size,
  portal: fake.portalConfigurations.size,
  webhooks: fake.webhookEndpoints.size,
});
/** The `NAME=value` lines of the output */
const envLines = (message: string) =>
  Object.fromEntries([...message.matchAll(/^([A-Z_]+)=(\S+)$/gm)].map((m) => [m[1]!, m[2]!]));
const setup = (...args: string[]) => runBillingSetup(env, args);
const price = (key: string) => [...fake.prices.values()].find((p) => p.lookup_key === key)!;

describe('billing setup', () => {
  it('only reads and explains without --apply', async () => {
    const r = await setup();
    expect(r.code).toBe(0);
    expect(writes()).toEqual([]);
    expect(counts()).toEqual({ products: 0, prices: 0, portal: 0, webhooks: 0 });
    expect(r.message).toContain('テスト環境（請求しません）');
    expect(r.message).toContain('作成します：voxigon Personal（voxigon_personal）');
    expect(r.message).toContain('作成します：Personal 月払い 1,980円（voxigon_personal_monthly）');
    expect(r.message).toContain('作成します：Team 年払い 71,760円（voxigon_team_yearly）');
    expect(r.message).toContain(`作成します：${ENDPOINT}`);
    expect(r.message).toContain('上の 8件を行うには --apply を付けて実行してください');
    expect(envLines(r.message)).toEqual({});
  });

  it('creates everything the code needs, and prints the values to set', async () => {
    const r = await setup('--apply');
    expect(r.code).toBe(0);
    expect(
      [...fake.products.values()].map(({ id, name, active }) => ({ id, name, active })),
    ).toEqual([
      { id: 'voxigon_personal', name: 'voxigon Personal', active: true },
      { id: 'voxigon_team', name: 'voxigon Team', active: true },
    ]);
    expect(
      [...fake.prices.values()].map((p) => [
        p.lookup_key,
        p.product,
        p.unit_amount,
        p.currency,
        p.recurring.interval,
        p.recurring.interval_count,
        p.tax_behavior,
      ]),
    ).toEqual([
      ['voxigon_personal_monthly', 'voxigon_personal', 1_980, 'jpy', 'month', 1, 'inclusive'],
      ['voxigon_personal_yearly', 'voxigon_personal', 17_760, 'jpy', 'year', 1, 'inclusive'],
      ['voxigon_team_monthly', 'voxigon_team', 7_980, 'jpy', 'month', 1, 'inclusive'],
      ['voxigon_team_yearly', 'voxigon_team', 71_760, 'jpy', 'year', 1, 'inclusive'],
    ]);
    const [portal] = fake.portalConfigurations.values();
    expect(portal).toMatchObject({
      active: true,
      features: {
        customer_update: { enabled: true, allowed_updates: ['name', 'email', 'address'] },
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        // Changing the plan and canceling have their own screens with limits and consequences
        subscription_cancel: { enabled: false },
        subscription_update: { enabled: false },
      },
    });
    const [endpoint] = fake.webhookEndpoints.values();
    expect(endpoint).toMatchObject({
      url: ENDPOINT,
      status: 'enabled',
      api_version: STRIPE_API_VERSION,
      enabled_events: [...HANDLED_STRIPE_EVENTS],
    });

    const lines = envLines(r.message);
    expect(lines).toEqual({
      BILLING_DRIVER: 'stripe',
      STRIPE_PRICE_PERSONAL_MONTHLY: price('voxigon_personal_monthly').id,
      STRIPE_PRICE_PERSONAL_YEARLY: price('voxigon_personal_yearly').id,
      STRIPE_PRICE_TEAM_MONTHLY: price('voxigon_team_monthly').id,
      STRIPE_PRICE_TEAM_YEARLY: price('voxigon_team_yearly').id,
      STRIPE_PORTAL_CONFIGURATION: portal!.id,
      STRIPE_WEBHOOK_SECRET: expect.stringMatching(/^whsec_[0-9a-f]{32}$/),
    });
    // One secret, once, with the warning next to it. Never the key
    expect(r.message.split(lines.STRIPE_WEBHOOK_SECRET!)).toHaveLength(2);
    expect(r.message).toContain('STRIPE_WEBHOOK_SECRET は秘密の値で、表示するのは今回だけです');
    expect(r.message).not.toContain(KEY);

    // The app accepts these values and shows the prices
    const saved = { ...process.env };
    Object.assign(process.env, lines, env, { APP_ENV: 'test', BILLING_DRIVER: 'stripe' });
    resetConfigForTests();
    resetPriceCacheForTests();
    try {
      const prices = await getPlanPrices(getConfig());
      expect(prices.team).toMatchObject({
        month: { state: 'available', amount: 7_980 },
        year: { state: 'available', amount: 71_760 },
      });
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
      resetConfigForTests();
      resetPriceCacheForTests();
    }
  });

  it('changes nothing when it runs again, and does not show the secret a second time', async () => {
    const first = await setup('--apply');
    const lines = envLines(first.message);
    const before = counts();
    fake.apiCalls.length = 0;
    const again = await setup('--apply');
    expect(again.code).toBe(0);
    expect(writes()).toEqual([]);
    expect(counts()).toEqual(before);
    expect(again.message).not.toContain('whsec_1');
    expect(again.message).not.toContain(lines.STRIPE_WEBHOOK_SECRET!);
    expect(again.message).toContain('署名シークレットを表示してください');
    const { STRIPE_WEBHOOK_SECRET: _, ...ids } = lines;
    expect(envLines(again.message)).toEqual(ids);
    // With the values in place there is nothing left to set
    env = { ...env, ...lines };
    const done = await setup();
    expect(envLines(done.message)).toEqual({});
    expect(done.message).toContain('設定済み：BILLING_DRIVER、STRIPE_PRICE_PERSONAL_MONTHLY、');
    expect(done.message).toContain('書き込むものはありません');
  });

  it('repairs what was changed by hand', async () => {
    await setup('--apply');
    const [endpoint] = fake.webhookEndpoints.values();
    const [portal] = fake.portalConfigurations.values();
    fake.products.get('voxigon_team')!.name = 'ビジネス';
    price('voxigon_team_yearly').active = false;
    price('voxigon_team_monthly').tax_behavior = 'unspecified';
    portal!.features.subscription_cancel!.enabled = true;
    endpoint!.enabled_events = ['invoice.paid', 'customer.created'];
    endpoint!.status = 'disabled';
    const before = counts();
    const plan = await setup();
    expect(plan.message).toContain('上の 5件を行うには');
    const r = await setup('--apply');
    expect(r.code).toBe(0);
    expect(counts()).toEqual(before);
    expect(fake.products.get('voxigon_team')!.name).toBe('voxigon Team');
    expect(price('voxigon_team_yearly').active).toBe(true);
    expect(price('voxigon_team_monthly').tax_behavior).toBe('inclusive');
    expect(portal!.features.subscription_cancel!.enabled).toBe(false);
    expect(endpoint).toMatchObject({
      status: 'enabled',
      enabled_events: [...HANDLED_STRIPE_EVENTS],
    });
  });

  it('keeps an amount that was set in Stripe until it is told to replace it', async () => {
    await setup('--apply');
    const old = price('voxigon_personal_monthly');
    old.unit_amount = 2_480;
    fake.apiCalls.length = 0;
    const kept = await setup('--apply');
    expect(kept.code).toBe(0);
    expect(writes()).toEqual([]);
    expect(kept.message).toContain('変更なし：Personal 月払い 2,480円');
    expect(kept.message).toContain('金額がコードの一覧（1,980円）と違います');
    expect(envLines(kept.message).STRIPE_PRICE_PERSONAL_MONTHLY).toBe(old.id);

    const replaced = await setup('--apply', '--replace-prices');
    expect(replaced.code).toBe(0);
    const next = price('voxigon_personal_monthly');
    expect(next).toMatchObject({ unit_amount: 1_980, tax_behavior: 'inclusive', active: true });
    expect(next.id).not.toBe(old.id);
    expect(envLines(replaced.message).STRIPE_PRICE_PERSONAL_MONTHLY).toBe(next.id);
    // Running subscriptions and the configured ID stay valid until the new value is deployed
    expect(old).toMatchObject({ active: true, lookup_key: null });
    expect(replaced.message).toContain(`前の価格（${old.id}、2,480円）のまま続きます`);
    expect(writes()).toHaveLength(1);
  });

  it('reports a price that does not belong to the plan, and gives no value for it', async () => {
    await setup('--apply');
    price('voxigon_team_monthly').currency = 'usd';
    price('voxigon_personal_yearly').recurring.interval = 'month';
    price('voxigon_team_yearly').tax_behavior = 'exclusive';
    const r = await setup('--apply');
    expect(r.code).toBe(1);
    expect(r.message).toContain('は通貨がこのプランと合いません');
    expect(r.message).toContain('は期間がこのプランと合いません');
    expect(r.message).toContain('は税の扱い（税別）がこのプランと合いません');
    expect(Object.keys(envLines(r.message))).toEqual([
      'BILLING_DRIVER',
      'STRIPE_PRICE_PERSONAL_MONTHLY',
      'STRIPE_PORTAL_CONFIGURATION',
    ]);
    expect((await setup()).message).toContain('確認が必要な項目が 3件あります');
    expect((await setup('--apply', '--replace-prices')).code).toBe(0);
    expect(price('voxigon_team_monthly')).toMatchObject({ currency: 'jpy', unit_amount: 7_980 });
  });

  it('refuses to mix real money with anything but production, before any request', async () => {
    const cases: [Record<string, string | undefined>, string][] = [
      [{ STRIPE_SECRET_KEY: 'sk_live_x1' }, '本番の鍵と APP_ENV=staging は一緒に使えません'],
      [{ STRIPE_SECRET_KEY: 'rk_live_x1', APP_ENV: undefined }, 'APP_ENV=development'],
      [{ APP_ENV: 'production' }, 'テスト環境の鍵と APP_ENV=production は一緒に使えません'],
      [
        { STRIPE_SECRET_KEY: 'sk_live_x1', APP_ENV: 'production' },
        '本番の鍵は https://api.stripe.com だけに送ります',
      ],
      [{ STRIPE_SECRET_KEY: undefined }, 'STRIPE_SETUP_KEY がありません'],
      [{ STRIPE_SECRET_KEY: 'pk_test_x1' }, 'STRIPE_SECRET_KEY が Stripe のシークレットキー'],
      [{ STRIPE_SETUP_KEY: 'pk_test_x1' }, 'STRIPE_SETUP_KEY が Stripe のシークレットキー'],
      [{ STRIPE_SETUP_KEY: 'sk_live_x1' }, '本番の鍵と APP_ENV=staging は一緒に使えません'],
      [{ APP_ENV: 'prod' }, 'APP_ENV=prod は使えません'],
      [{ APP_BASE_URL: 'app.example.com' }, 'APP_BASE_URL が URL ではありません'],
    ];
    for (const [over, text] of cases) {
      const r = await runBillingSetup({ ...env, ...over }, ['--apply']);
      expect(r.code, text).toBe(2);
      expect(r.message).toContain(text);
      expect(r.message).not.toContain('_x1');
    }
    expect((await setup('--aply')).code).toBe(2);
    expect(fake.apiCalls).toEqual([]);
  });

  it('prefers its own key to the one of the app, which may do less', async () => {
    const keys = () => new Set(fake.apiCalls.map((c) => c.key));
    await setup();
    expect(keys()).toEqual(new Set([KEY]));
    fake.apiCalls.length = 0;
    // Where the app runs, its key is always set
    await runBillingSetup({ ...env, STRIPE_SETUP_KEY: 'rk_test_setup' }, []);
    expect(keys()).toEqual(new Set(['rk_test_setup']));
    fake.apiCalls.length = 0;
    await runBillingSetup({ ...env, STRIPE_SETUP_KEY: ' ' }, []);
    expect(keys()).toEqual(new Set([KEY]));
  });

  it('continues after an error without making anything twice', async () => {
    // Two failures: the client repeats a request once by itself
    fake.failNextApiCalls(2, 500, /^POST \/v1\/webhook_endpoints$/);
    const r = await setup('--apply');
    expect(r.code).toBe(1);
    expect(r.message).toContain('Stripe がエラーを返したため、ここで止めました');
    // What exists already is still printed
    expect(Object.keys(envLines(r.message))).toHaveLength(6);
    fake.failNextApiCalls(1, 503, /^POST \/v1\/webhook_endpoints$/);
    const next = await setup('--apply');
    expect(next.code).toBe(0);
    expect(counts()).toEqual({ products: 2, prices: 4, portal: 1, webhooks: 1 });
    expect(envLines(next.message).STRIPE_WEBHOOK_SECRET).toMatch(/^whsec_/);
  });

  it('says so when the key is not accepted', async () => {
    fake.failNextApiCalls(1, 401);
    const r = await setup('--apply');
    expect(r.code).toBe(1);
    expect(r.message).not.toContain(KEY);
    expect(counts()).toEqual({ products: 0, prices: 0, portal: 0, webhooks: 0 });
  });

  it('leaves an endpoint of another deployment alone', async () => {
    await setup('--apply');
    env.APP_BASE_URL = 'https://app.example.test/';
    const r = await setup('--apply');
    expect(r.code).toBe(0);
    expect([...fake.webhookEndpoints.values()].map((e) => e.url)).toEqual([
      ENDPOINT,
      'https://app.example.test/api/v1/billing/stripe/webhook',
    ]);
    expect(counts()).toMatchObject({ products: 2, prices: 4, portal: 1 });
  });

  it('points local development to the Stripe CLI, because Stripe cannot reach it', async () => {
    env.APP_BASE_URL = 'http://localhost:3000';
    const r = await setup('--apply');
    expect(r.code).toBe(0);
    expect(fake.webhookEndpoints.size).toBe(0);
    expect(r.message).toContain(
      'stripe listen --forward-to http://localhost:3000/api/v1/billing/stripe/webhook',
    );
  });

  it('runs from the command line before the app is configured', async () => {
    const bare: Record<string, string> = { ...env, PATH: process.env.PATH! };
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', 'src/server/admin-cli.ts', 'billing', 'setup'],
      { env: bare as NodeJS.ProcessEnv },
    );
    expect(stdout).toContain('作成します：voxigon Team（voxigon_team）');
    expect(stdout).not.toContain('DATABASE_URL');
    expect(writes()).toEqual([]);
  });
});
