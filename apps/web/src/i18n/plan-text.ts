import type { PlanFeatureDetails, PlanLimitDetails } from '@/server/billing/entitlements';
import {
  PLANS,
  type BillingInterval,
  type PlanDefinition,
  type PlanKey,
  type PlanLimits,
  type ShownLimits,
} from '@/server/billing/plans';
import { formatNumber, formatStorage, narrowYen } from './format';
import type { UiLocale } from './locales';
import type { Translate } from './t';

/** Texts about plans and prices that the server (errors, mails) and the screens build the same way */

/** A countable limit that the current usage exceeds */
export interface OverLimit {
  limit: Extract<keyof PlanLimits, 'sites' | 'customDomains' | 'members' | 'storageMb'>;
  current: number;
  max: number;
}

/** Whether it is enough to remove members. After the end of a contract nothing else can be reduced */
export const onlyMembersOver = (over: readonly OverLimit[]) =>
  over.every((o) => o.limit === 'members');

/** "サイト 4件（上限 3件）、メンバー 6人（上限 5人）" */
export function overLimitText(t: Translate, locale: UiLocale, over: readonly OverLimit[]): string {
  return over
    .map(({ limit, current, max }) => {
      const amount = (n: number) => (limit === 'storageMb' ? formatStorage(n, locale) : n);
      return t(`org.billing.over.${limit}`, { used: amount(Math.ceil(current)), max: amount(max) });
    })
    .join(t('org.billing.listSeparator'));
}

/**
 * What the plan does not allow, then which plan does. The text of the errors `plan_limit` and `plan_feature`, and of an
 * upgrade prompt that opens without an error.
 */
export function planNeedText(
  t: Translate,
  locale: UiLocale,
  need: PlanLimitDetails | PlanFeatureDetails,
): string {
  const plan = PLANS[need.plan].name;
  const what =
    'feature' in need
      ? t(`errors.plan_feature_${need.feature}`, { plan })
      : need.limit === 'customDomains' && need.max === 0
        ? t('errors.plan_limit_customDomains_none', { plan })
        : t(`errors.plan_limit_${need.limit}`, {
            plan,
            max: need.limit === 'storageMb' ? formatStorage(need.max, locale) : need.max,
          });
  const way = need.requiredPlan
    ? t('feature' in need ? 'errors.plan_way_feature' : 'errors.plan_way_limit', {
        required: PLANS[need.requiredPlan].name,
      })
    : t('errors.plan_way_contact');
  return locale === 'ja' ? `${what}${way}` : `${what} ${way}`;
}

/** "Personal（月払い）". Without an interval (Free, individual contract) only the name */
export function planLabel(t: Translate, plan: PlanKey, interval: BillingInterval | null): string {
  const name = PLANS[plan].name;
  return interval ? t(`org.billing.planInterval.${interval}`, { plan: name }) : name;
}

/** An amount as Stripe gives it. Yen has no smaller unit; most other currencies count in hundredths */
export function money(amount: number, currency: string, locale: UiLocale): string {
  const zeroDecimal = ['jpy', 'krw', 'vnd'].includes(currency.toLowerCase());
  const text = formatNumber(zeroDecimal ? amount : amount / 100, locale, {
    style: 'currency',
    currency: currency.toUpperCase(),
    // Korean would write "JP¥"
    ...(currency.toLowerCase() === 'jpy' && { currencyDisplay: 'narrowSymbol' }),
  });
  return narrowYen(text);
}

/** "¥1,980／月（税込）" as its amount and the rest, so that the screens can set the amount larger */
export function priceParts(...[t, locale, p]: Parameters<typeof priceText>): {
  before: string;
  amount: string;
  after: string;
} {
  const amount = money(p.amount, p.currency, locale);
  const text = priceText(t, locale, p);
  const at = text.indexOf(amount);
  return { before: text.slice(0, at), amount, after: text.slice(at + amount.length) };
}

/** "¥1,980／月（税込）" */
export function priceText(
  t: Translate,
  locale: UiLocale,
  p: {
    amount: number;
    currency: string;
    interval: BillingInterval;
    taxBehavior: 'inclusive' | 'exclusive' | 'unspecified';
  },
): string {
  return t(`org.billing.price.${p.taxBehavior}`, {
    amount: money(p.amount, p.currency, locale),
    interval: t(`org.billing.interval.${p.interval}`),
  });
}

/** Monthly share of a yearly price. null unless it is a whole number, so that the text never rounds a price */
export function perMonthText(
  t: Translate,
  locale: UiLocale,
  p: { amount: number; currency: string; interval: BillingInterval },
): string | null {
  if (p.interval !== 'year' || p.amount % 12 !== 0) return null;
  return t('org.billing.perMonth', { amount: money(p.amount / 12, p.currency, locale) });
}

/**
 * What a plan includes, as names and values: the limits, then the features. Every plan has the same rows in the same
 * order, also for what it does not include (then the value is false), so that plans can be compared side by side.
 *
 * The limits of an individual contract are where the talk begins, here as on the pricing page (marketing/pricing/
 * rows.ts). An organization that has such a contract (`agreed`) sees the limits that were agreed.
 */
export function planRows(
  t: Translate,
  locale: UiLocale,
  p: { key: PlanKey; limits: ShownLimits; features: PlanDefinition['features'] },
  { agreed = false } = {},
): {
  key: Exclude<keyof PlanLimits | keyof PlanDefinition['features'], 'removeBadge'> | 'badge';
  name: string;
  value: string | boolean;
}[] {
  const l = p.limits;
  const none = t('org.billing.rows.none');
  const most = (value: string) =>
    p.key === 'enterprise' && !agreed ? t('org.billing.rows.from', { value }) : value;
  const values = {
    sites: most(t('org.billing.unit.count', { n: l.sites })),
    customDomains: l.customDomains
      ? most(t('org.billing.unit.count', { n: l.customDomains }))
      : none,
    members: most(t('org.billing.unit.people', { n: l.members })),
    storageMb: most(formatStorage(l.storageMb, locale)),
    languages: t('org.billing.rows.languagesValue', { n: l.languages }),
    ...(l.aiMonthlyBudgetYen !== null && {
      aiMonthlyBudgetYen: l.aiMonthlyBudgetYen
        ? most(t('org.billing.rows.aiValue', { yen: l.aiMonthlyBudgetYen }))
        : none,
    }),
    badge: t(`org.billing.rows.${p.features.removeBadge ? 'badgeHidden' : 'badgeShown'}`),
    approvals: p.features.approvals,
    auditLog: p.features.auditLog,
    extensions: p.features.extensions,
  };
  return (Object.keys(values) as (keyof typeof values)[]).map((key) => ({
    key,
    name: t(`org.billing.rows.${key}`),
    value: values[key]!,
  }));
}
