import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_PRICES, FakeStripe } from '../../../test/fake-stripe';
import { getConfig, resetConfigForTests } from '../config';
import { getPlanPrices, planForPrice, resetPriceCacheForTests, sellablePrice } from './prices';

const SETTINGS: Record<string, string> = {
  BILLING_DRIVER: 'stripe',
  STRIPE_SECRET_KEY: 'sk_test_prices',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_prices_0123456789',
  STRIPE_PRICE_PERSONAL_MONTHLY: FAKE_PRICES.personal.month,
  STRIPE_PRICE_PERSONAL_YEARLY: FAKE_PRICES.personal.year,
  STRIPE_PRICE_TEAM_MONTHLY: FAKE_PRICES.team.month,
  STRIPE_PRICE_TEAM_YEARLY: FAKE_PRICES.team.year,
};
const MINUTE = 60_000;
const T0 = Date.parse('2031-01-01T00:00:00Z');

let fake: FakeStripe;
const priceCalls = () => fake.apiCalls.filter((c) => c.path.startsWith('/v1/prices/')).length;
/** Let a fetch in the background finish */
const settle = () => new Promise((r) => setTimeout(r, 100));

function configure(over: Record<string, string | undefined> = {}) {
  for (const [k, v] of Object.entries({ ...SETTINGS, STRIPE_API_BASE: fake.url, ...over }))
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  resetConfigForTests();
}

beforeAll(async () => {
  fake = new FakeStripe();
  await fake.start();
});
beforeEach(() => {
  configure();
  resetPriceCacheForTests();
  fake.apiCalls.length = 0;
});
afterAll(async () => {
  for (const k of [...Object.keys(SETTINGS), 'STRIPE_API_BASE']) delete process.env[k];
  resetConfigForTests();
  await fake.stop();
});

describe('prices on a page', () => {
  it('come from Stripe and are fetched once for many visitors', async () => {
    const many = await Promise.all([1, 2, 3].map(() => getPlanPrices(getConfig(), T0)));
    for (const p of many)
      expect(p).toEqual({
        personal: {
          month: {
            state: 'available',
            amount: 1_980,
            currency: 'jpy',
            interval: 'month',
            taxBehavior: 'inclusive',
          },
          year: {
            state: 'available',
            amount: 17_760,
            currency: 'jpy',
            interval: 'year',
            taxBehavior: 'inclusive',
          },
        },
        team: {
          month: {
            state: 'available',
            amount: 7_980,
            currency: 'jpy',
            interval: 'month',
            taxBehavior: 'inclusive',
          },
          year: {
            state: 'available',
            amount: 71_760,
            currency: 'jpy',
            interval: 'year',
            taxBehavior: 'inclusive',
          },
        },
      });
    expect(priceCalls()).toBe(4);
    await getPlanPrices(getConfig(), T0 + 9 * MINUTE);
    expect(priceCalls()).toBe(4);
  });

  it('stay on the page while Stripe is down, and are fetched again later', async () => {
    const known = await getPlanPrices(getConfig(), T0);
    fake.failNextApiCalls(4, 503);
    // After 10 minutes the known price is shown at once and the new fetch runs behind it
    expect(await getPlanPrices(getConfig(), T0 + 11 * MINUTE)).toEqual(known);
    await settle();
    expect(priceCalls()).toBe(8);
    // No storm of requests while it is down
    expect(await getPlanPrices(getConfig(), T0 + 11 * MINUTE + 10_000)).toEqual(known);
    await settle();
    expect(priceCalls()).toBe(8);
    expect(await getPlanPrices(getConfig(), T0 + 12 * MINUTE)).toEqual(known);
    await settle();
    expect(priceCalls()).toBe(12);
  });

  it('are "unavailable" without a known price, and the next attempt waits 30 seconds', async () => {
    fake.failNextApiCalls(4, 500);
    const down = await getPlanPrices(getConfig(), T0);
    expect(down.personal).toEqual({
      month: { state: 'unavailable' },
      year: { state: 'unavailable' },
    });
    expect((await getPlanPrices(getConfig(), T0 + 29_000)).team.month.state).toBe('unavailable');
    expect(priceCalls()).toBe(4);
    expect((await getPlanPrices(getConfig(), T0 + 31_000)).team.month.state).toBe('available');
  });

  it('do not offer a yearly price that is not configured, but report a missing monthly one', async () => {
    configure({ STRIPE_PRICE_PERSONAL_YEARLY: undefined, STRIPE_PRICE_TEAM_YEARLY: undefined });
    const p = await getPlanPrices(getConfig(), T0);
    expect(p.personal.year).toEqual({ state: 'not_offered' });
    expect(p.team.year).toEqual({ state: 'not_offered' });
    expect(p.personal.month.state).toBe('available');
    await expect(sellablePrice('team', 'year')).rejects.toMatchObject({
      status: 503,
      code: 'price_unavailable',
    });
  });

  it('are not sold when the configured Price is something else than announced', async () => {
    const product = fake.newProduct({ name: 'x' }).id;
    const usd = fake.newPrice({ product, unit_amount: 20, interval: 'month', currency: 'usd' });
    const yearlyAsMonthly = FAKE_PRICES.personal.year;
    const archived = fake.newPrice({ product, unit_amount: 7_980, interval: 'month' });
    archived.active = false;
    for (const wrong of [usd.id, yearlyAsMonthly, archived.id, 'price_missing']) {
      resetPriceCacheForTests();
      configure({ STRIPE_PRICE_TEAM_MONTHLY: wrong, STRIPE_PRICE_PERSONAL_YEARLY: undefined });
      const p = await getPlanPrices(getConfig(), T0);
      expect(p.team.month, wrong).toEqual({ state: 'unavailable' });
      expect(p.personal.month.state).toBe('available');
      await expect(sellablePrice('team', 'month'), wrong).rejects.toBeTruthy();
    }
  });

  it('are absent in a deployment without contracts', async () => {
    configure({ BILLING_DRIVER: undefined });
    const p = await getPlanPrices(getConfig(), T0);
    expect(p.personal).toEqual({
      month: { state: 'unavailable' },
      year: { state: 'not_offered' },
    });
    expect(priceCalls()).toBe(0);
  });
});

describe('a price for a purchase', () => {
  it('is fetched again after an outage instead of being guessed', async () => {
    fake.failNextApiCalls(4, 500);
    await getPlanPrices(getConfig());
    // The page may wait 30 seconds, a buyer does not
    expect(await sellablePrice('personal', 'year')).toMatchObject({
      id: FAKE_PRICES.personal.year,
      amount: 17_760,
    });
    fake.failNextApiCalls(2, 500);
    await expect(sellablePrice('team', 'year')).rejects.toMatchObject({ retryable: true });
  });

  it('is found again from its ID', () => {
    expect(planForPrice(FAKE_PRICES.team.year)).toEqual({ plan: 'team', interval: 'year' });
    expect(planForPrice(FAKE_PRICES.personal.month)).toEqual({
      plan: 'personal',
      interval: 'month',
    });
    for (const other of ['price_other', '', null, undefined])
      expect(planForPrice(other)).toBeNull();
  });
});
