import { describe, expect, it } from 'vitest';
import { rowsOf } from '@/marketing/pricing/rows';
import { fill, textsOf } from '@/marketing/texts';
import { offeredLimits, PLAN_KEYS, PLANS } from '@/server/billing/plans';
import { translatorFor } from '@/server/texts';
import { UI_LOCALES } from './locales';
import { planRows } from './plan-text';

describe('the limits of the plans', () => {
  const free = 100;
  it.each(UI_LOCALES)('mean the same on the pricing page and in the workspace (%s)', (locale) => {
    const t = translatorFor(locale);
    const open = (wording: string) => {
      const [before, after] = wording.split('#');
      return (value: unknown) =>
        typeof value === 'string' && value.startsWith(before!) && value.endsWith(after!);
    };
    const publicly = open(fill(textsOf(locale).plans.from, { n: '#' }));
    const inside = open(t('org.billing.rows.from', { value: '#' }));
    for (const key of PLAN_KEYS) {
      const plan = { key, name: PLANS[key].name, features: PLANS[key].features };
      const limits = offeredLimits(key, free);
      // The kind of price is what makes a contract of its own on the pricing page
      const kind = key === 'enterprise' ? 'contract' : 'free';
      const shown = rowsOf({ ...plan, limits, price: { kind, text: '' } }, locale);
      const rows = planRows(t, locale, { ...plan, limits });
      const names = { ai: 'aiMonthlyBudgetYen' } as Record<string, string>;
      expect(rows.filter((r) => inside(r.value)).map((r) => r.key)).toEqual(
        shown.filter(([, value]) => publicly(value)).map(([row]) => names[row] ?? row),
      );
      expect(rows.some((r) => inside(r.value))).toBe(key === 'enterprise');
    }
  });

  it('of a contract that somebody has are the agreed ones', () => {
    const { key, features } = PLANS.enterprise;
    const limits = { ...offeredLimits(key, free), sites: 240 };
    const value = (agreed: boolean) =>
      planRows(translatorFor('ja'), 'ja', { key, limits, features }, { agreed })[0]!.value;
    expect([value(false), value(true)]).toEqual(['240件から', '240件']);
  });
});
