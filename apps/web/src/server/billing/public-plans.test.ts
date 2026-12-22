import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UI_LOCALES, type UiLocale } from '@/i18n/locales';
import { FAKE_PRICES, FakeStripe } from '../../../test/fake-stripe';
import { resetConfigForTests } from '../config';
import { closeDb } from '../db/client';
import { PLAN_KEYS, PLANS } from './plans';
import { resetPriceCacheForTests } from './prices';
import { getPublicPlans, type PublicPlan } from './public-plans';

let fake: FakeStripe;
let settings: Record<string, string>;
const before: Record<string, string | undefined> = {};

function configure(over: Record<string, string | undefined> = {}) {
  for (const [k, v] of Object.entries({ ...settings, ...over }))
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  resetConfigForTests();
  resetPriceCacheForTests();
}

beforeAll(async () => {
  fake = new FakeStripe();
  settings = {
    // Nobody listens there: the pricing page has to work without a database
    DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none',
    BILLING_DRIVER: 'stripe',
    STRIPE_SECRET_KEY: 'sk_test_public_plans',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_public_plans_0123',
    STRIPE_PRICE_PERSONAL_MONTHLY: FAKE_PRICES.personal.month,
    STRIPE_PRICE_PERSONAL_YEARLY: FAKE_PRICES.personal.year,
    STRIPE_PRICE_TEAM_MONTHLY: FAKE_PRICES.team.month,
    STRIPE_PRICE_TEAM_YEARLY: FAKE_PRICES.team.year,
    STRIPE_API_BASE: await fake.start(),
    AI_FREE_ALLOWANCE_YEN: String(PLANS.free.limits.aiMonthlyBudgetYen),
  };
  for (const k of Object.keys(settings)) before[k] = process.env[k];
  await closeDb();
});
beforeEach(() => {
  configure();
  fake.apiCalls.length = 0;
});
afterAll(async () => {
  configure(Object.fromEntries(Object.keys(settings).map((k) => [k, before[k]])));
  await fake.stop();
});

const byKey = (plans: PublicPlan[]) =>
  Object.fromEntries(plans.map((p) => [p.key, p])) as Record<PublicPlan['key'], PublicPlan>;

describe('the plans of the pricing page', () => {
  it('have the limits and features that are enforced, and the amounts of Stripe', async () => {
    const plans = await getPublicPlans('ja');
    expect(plans.map((p) => p.key)).toEqual([...PLAN_KEYS]);
    for (const p of plans)
      expect(p).toMatchObject({
        name: PLANS[p.key].name,
        limits: PLANS[p.key].limits,
        features: PLANS[p.key].features,
      });
    const { free, personal, team, enterprise } = byKey(plans);
    expect(free.price).toEqual({ kind: 'free', text: '￥0／月' });
    expect(enterprise.price).toEqual({ kind: 'contract', text: '料金は個別に見積もります' });
    expect(personal.price).toEqual({
      kind: 'listed',
      month: {
        state: 'available',
        amount: 1_980,
        currency: 'jpy',
        interval: 'month',
        taxBehavior: 'inclusive',
        text: '￥1,980／月（税込）',
        perMonthText: null,
      },
      year: {
        state: 'available',
        amount: 17_760,
        currency: 'jpy',
        interval: 'year',
        taxBehavior: 'inclusive',
        text: '￥17,760／年（税込）',
        perMonthText: '1か月あたり ￥1,480',
      },
      yearlySaving: { amount: 6_000, text: '月払いの12回分より￥6,000少なくなります' },
    });
    expect(team.price).toMatchObject({
      month: { text: '￥7,980／月（税込）' },
      year: { text: '￥71,760／年（税込）', perMonthText: '1か月あたり ￥5,980' },
      yearlySaving: { amount: 24_000 },
    });
  });

  it('are told in every language, row by row in the same order', async () => {
    for (const locale of UI_LOCALES) {
      const plans = await getPublicPlans(locale);
      expect(JSON.stringify(plans)).not.toMatch(/org\.billing|undefined|\{[a-z]+[,}]/);
      const order = [
        ...['sites', 'customDomains', 'members', 'storageMb', 'languages', 'aiMonthlyBudgetYen'],
        ...['badge', 'removeBadge', 'approvals', 'auditLog', 'extensions'],
      ];
      for (const p of plans) {
        const rows = p.contents.map((c) => order.indexOf(c.key));
        expect(rows).not.toContain(-1);
        expect(rows).toEqual([...rows].sort((a, b) => a - b));
      }
    }
    const en = byKey(await getPublicPlans('en'));
    expect(en.personal.contents.map((c) => c.text)).toEqual([
      '3 sites',
      '1 custom domain',
      '5 members',
      '5 GB of assets',
      'Up to 3 languages per site',
      'AI up to ¥500/month',
      'No “Made with voxigon” badge',
    ]);
  });

  it('promise only the AI that a person on Free can really use', async () => {
    const ai = async (allowance: string | undefined, locale: UiLocale = 'ja') => {
      configure({ AI_FREE_ALLOWANCE_YEN: allowance });
      const { free, personal } = byKey(await getPublicPlans(locale));
      // The allowance belongs to Free alone
      expect(personal.limits.aiMonthlyBudgetYen).toBe(500);
      const row = free.contents.find((c) => c.key === 'aiMonthlyBudgetYen')!;
      return [free.limits.aiMonthlyBudgetYen, row.text];
    };
    expect(await ai('100')).toEqual([100, 'AI 月100円分']);
    expect(await ai('50')).toEqual([50, 'AI 月50円分']);
    // The limit of the organization stays the ceiling
    expect(await ai('300')).toEqual([100, 'AI 月100円分']);
    // Unset means no AI on Free (D-13)
    expect(await ai(undefined)).toEqual([0, 'AI なし']);
    expect(await ai('0', 'en')).toEqual([0, 'No AI']);
    expect(await ai(undefined, 'ko')).toEqual([0, 'AI 없음']);
  });

  it('cost Stripe one request per price, however many people look', async () => {
    await Promise.all(UI_LOCALES.map((l) => getPublicPlans(l)));
    await getPublicPlans('ja');
    expect(fake.apiCalls).toHaveLength(4);
  });

  it('say so when a price is not known, instead of guessing one', async () => {
    fake.failNextApiCalls(100, 503);
    try {
      const { free, personal, team, enterprise } = byKey(await getPublicPlans('ja'));
      const unavailable = {
        state: 'unavailable',
        text: '料金を取得できませんでした（時間をおいて再読み込みしてください）',
      };
      for (const p of [personal, team])
        expect(p.price).toEqual({
          kind: 'listed',
          month: unavailable,
          year: unavailable,
          yearlySaving: null,
        });
      // Everything else is still there
      expect(free.price.kind).toBe('free');
      expect(enterprise.price.kind).toBe('contract');
      expect(team.contents.length).toBeGreaterThan(6);
    } finally {
      fake.failNextApiCalls(0);
    }
  });

  it('leave out yearly payment where it is not sold', async () => {
    configure({ STRIPE_PRICE_TEAM_YEARLY: undefined });
    const { personal, team } = byKey(await getPublicPlans('ja'));
    expect(team.price).toMatchObject({
      month: { state: 'available' },
      year: { state: 'not_offered' },
      yearlySaving: null,
    });
    expect(personal.price).toMatchObject({ year: { state: 'available' } });
  });

  it('claim no saving when a year costs as much as twelve months, or tax differs', async () => {
    const yearly = { product: 'prod_fake', interval: 'year' } as const;
    const same = fake.newPrice({ ...yearly, unit_amount: 1_980 * 12 });
    const plusTax = fake.newPrice({
      ...yearly,
      unit_amount: 60_000,
      tax_behavior: 'exclusive',
    });
    configure({ STRIPE_PRICE_PERSONAL_YEARLY: same.id, STRIPE_PRICE_TEAM_YEARLY: plusTax.id });
    const { personal, team } = byKey(await getPublicPlans('ja'));
    expect(personal.price).toMatchObject({ year: { amount: 23_760 }, yearlySaving: null });
    expect(team.price).toMatchObject({
      year: { state: 'available', amount: 60_000, taxBehavior: 'exclusive' },
      yearlySaving: null,
    });
  });

  it('work where plans are not sold at all', async () => {
    configure({ BILLING_DRIVER: 'none' });
    const { free, team } = byKey(await getPublicPlans('ja'));
    expect(free.price.kind).toBe('free');
    expect(team.price).toMatchObject({
      month: { state: 'unavailable' },
      year: { state: 'not_offered' },
    });
    expect(fake.apiCalls).toHaveLength(0);
  });
});
