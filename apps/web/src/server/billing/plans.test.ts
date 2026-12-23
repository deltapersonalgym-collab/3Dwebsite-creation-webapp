import { describe, expect, it } from 'vitest';
import { LIST_PRICES_JPY } from './list-prices';
import {
  ALL_FEATURES,
  BILLING_INTERVALS,
  isPaidPlanKey,
  isPlanKey,
  LIMIT_KEYS,
  limitsFor,
  PAID_PLAN_KEYS,
  parseLimitOverrides,
  PLAN_FEATURES,
  PLAN_KEYS,
  planChangeTiming,
  PLANS,
  requiredPlanForFeature,
  requiredPlanForLimit,
} from './plans';

describe('plans', () => {
  it('names the four plans the same way in every language', () => {
    expect(PLAN_KEYS.map((k) => PLANS[k].name)).toEqual(['Free', 'Personal', 'Team', 'Enterprise']);
    for (const k of PLAN_KEYS) expect(PLANS[k].key).toBe(k);
  });

  it('has the agreed limits and features', () => {
    const row = (k: (typeof PLAN_KEYS)[number]) => LIMIT_KEYS.map((l) => PLANS[k].limits[l]);
    expect(row('free')).toEqual([1, 0, 3, 500, 1, 100]);
    expect(row('personal')).toEqual([3, 1, 5, 5_000, 3, 500]);
    expect(row('team')).toEqual([20, 20, 30, 50_000, 3, 3_000]);
    expect(row('enterprise')).toEqual([100, 100, 300, 500_000, 3, 20_000]);
    const on = (k: (typeof PLAN_KEYS)[number]) => PLAN_FEATURES.filter((f) => PLANS[k].features[f]);
    expect(on('free')).toEqual([]);
    expect(on('personal')).toEqual(['removeBadge']);
    expect(on('team')).toEqual([...PLAN_FEATURES]);
    expect(on('enterprise')).toEqual([...PLAN_FEATURES]);
    expect(PLAN_FEATURES.every((f) => ALL_FEATURES[f])).toBe(true);
  });

  it('makes every plan at least as good as every plan below it, in every row', () => {
    for (const [i, lower] of PLAN_KEYS.entries())
      for (const higher of PLAN_KEYS.slice(i + 1)) {
        for (const l of LIMIT_KEYS)
          expect(PLANS[higher].limits[l], `${higher}.${l} >= ${lower}.${l}`).toBeGreaterThanOrEqual(
            PLANS[lower].limits[l],
          );
        for (const f of PLAN_FEATURES)
          if (PLANS[lower].features[f])
            expect(PLANS[higher].features[f], `${higher} includes ${f} of ${lower}`).toBe(true);
      }
    // A paid plan has to be better than Free somewhere, not only equal
    for (const k of PLAN_KEYS.slice(1))
      expect(LIMIT_KEYS.some((l) => PLANS[k].limits[l] > PLANS.free.limits[l])).toBe(true);
  });

  it('keeps the monthly model cost of a paid plan inside its monthly revenue, yearly billing included', () => {
    for (const plan of PAID_PLAN_KEYS) {
      const revenue = Math.min(LIST_PRICES_JPY[plan].month, LIST_PRICES_JPY[plan].year / 12);
      expect(PLANS[plan].limits.aiMonthlyBudgetYen).toBeLessThan(revenue);
    }
  });

  it('charges less per month when billed yearly', () => {
    for (const plan of PAID_PLAN_KEYS) {
      const { month, year } = LIST_PRICES_JPY[plan];
      expect(year).toBeLessThan(month * 12);
      expect(Number.isInteger(year / 12)).toBe(true);
    }
  });

  it('does not accept the keys used before the rename', () => {
    for (const old of ['starter', 'business', '', null, undefined, 'Free']) {
      expect(isPlanKey(old)).toBe(false);
      expect(isPaidPlanKey(old)).toBe(false);
    }
    expect(isPlanKey('enterprise')).toBe(true);
    // Enterprise cannot be bought in the product
    expect(isPaidPlanKey('enterprise')).toBe(false);
  });

  it('finds the lowest plan that lifts a limit or includes a feature', () => {
    expect(requiredPlanForLimit('free', 'sites', 2)).toBe('personal');
    expect(requiredPlanForLimit('free', 'sites', 4)).toBe('team');
    expect(requiredPlanForLimit('personal', 'members', 6)).toBe('team');
    expect(requiredPlanForLimit('team', 'sites', 21)).toBe('enterprise');
    expect(requiredPlanForLimit('team', 'sites', 101)).toBeNull();
    // Never a plan the organization already has or has left behind
    expect(requiredPlanForLimit('enterprise', 'sites', 2)).toBeNull();
    expect(requiredPlanForFeature('removeBadge')).toBe('personal');
    for (const f of ['approvals', 'auditLog', 'extensions'] as const)
      expect(requiredPlanForFeature(f)).toBe('team');
  });

  it('applies agreed limits to Enterprise only and ignores unusable values', () => {
    const raw = { sites: 250, members: -1, storageMb: '9', languages: 1.5, other: 3 };
    expect(parseLimitOverrides(raw)).toEqual({ sites: 250 });
    // The AI budget of an organization has its own column
    expect(parseLimitOverrides({ aiMonthlyBudgetYen: 50_000 })).toEqual({});
    expect(limitsFor('enterprise', raw)).toEqual({ ...PLANS.enterprise.limits, sites: 250 });
    expect(limitsFor('team', raw)).toEqual(PLANS.team.limits);
    expect(limitsFor('enterprise', null)).toEqual(PLANS.enterprise.limits);
  });

  it('changes upwards at once and downwards or yearly → monthly at the end of the period', () => {
    const at = (
      from: ['personal' | 'team', 'month' | 'year'],
      to: ['personal' | 'team', 'month' | 'year'],
    ) => planChangeTiming({ plan: from[0], interval: from[1] }, { plan: to[0], interval: to[1] });
    expect(at(['personal', 'month'], ['team', 'month'])).toBe('immediate');
    expect(at(['personal', 'month'], ['personal', 'year'])).toBe('immediate');
    expect(at(['personal', 'month'], ['team', 'year'])).toBe('immediate');
    expect(at(['personal', 'year'], ['team', 'year'])).toBe('immediate');
    expect(at(['team', 'month'], ['personal', 'month'])).toBe('period_end');
    expect(at(['team', 'month'], ['personal', 'year'])).toBe('period_end');
    expect(at(['team', 'year'], ['personal', 'year'])).toBe('period_end');
    expect(at(['team', 'year'], ['personal', 'month'])).toBe('period_end');
    expect(at(['personal', 'year'], ['personal', 'month'])).toBe('period_end');
    // The higher plan starts at once only with yearly billing: the year already paid is not turned into a credit
    expect(at(['personal', 'year'], ['team', 'month'])).toBe('period_end');
    expect(BILLING_INTERVALS).toEqual(['month', 'year']);
  });
});
