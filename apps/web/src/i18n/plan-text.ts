import type { PlanFeatureDetails, PlanLimitDetails } from '@/server/billing/entitlements';
import {
  PLAN_FEATURES,
  PLANS,
  type BillingInterval,
  type PlanDefinition,
  type PlanKey,
  type PlanLimits,
} from '@/server/billing/plans';
import { formatNumber, formatStorage } from './format';
import type { UiLocale } from './locales';
import type { Translate } from './t';

/** Texts about plans and prices that the server (errors, mails) and the screens build the same way */

/** A countable limit that the current usage exceeds */
export interface OverLimit {
  limit: Extract<keyof PlanLimits, 'sites' | 'customDomains' | 'members' | 'storageMb'>;
  current: number;
  max: number;
}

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
  return formatNumber(zeroDecimal ? amount : amount / 100, locale, {
    style: 'currency',
    currency: currency.toUpperCase(),
    // Every plan is priced in yen. Korean would write "JP¥" beside the "¥0" of the Free plan
    ...(currency.toLowerCase() === 'jpy' && { currencyDisplay: 'narrowSymbol' }),
  });
}

/** "￥1,980／月（税込）" as its amount and the rest, so that the screens can set the amount larger */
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

/** "￥1,980／月（税込）" */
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
 * What a plan includes, one text per row: the limits, then the features. Every plan has the same rows in the same
 * order, so that two plans can be compared line by line.
 */
export function planContents(
  t: Translate,
  locale: UiLocale,
  p: Pick<PlanDefinition, 'limits' | 'features'>,
): { key: keyof PlanLimits | keyof PlanDefinition['features'] | 'badge'; text: string }[] {
  const l = p.limits;
  return [
    { key: 'sites', text: t('org.billing.limits.sites', { n: l.sites }) },
    {
      key: 'customDomains',
      text:
        l.customDomains === 0
          ? t('org.billing.limits.domainsNone')
          : t('org.billing.limits.domains', { n: l.customDomains }),
    },
    { key: 'members', text: t('org.billing.limits.members', { n: l.members }) },
    {
      key: 'storageMb',
      text: t('org.billing.limits.storage', { size: formatStorage(l.storageMb, locale) }),
    },
    { key: 'languages', text: t('org.billing.limits.languages', { n: l.languages }) },
    {
      key: 'aiMonthlyBudgetYen',
      text:
        l.aiMonthlyBudgetYen === 0
          ? t('org.billing.limits.aiNone')
          : t('org.billing.limits.ai', { yen: l.aiMonthlyBudgetYen }),
    },
    ...(p.features.removeBadge
      ? []
      : [{ key: 'badge' as const, text: t('org.billing.features.badge') }]),
    ...PLAN_FEATURES.filter((f) => p.features[f]).map((f) => ({
      key: f,
      text: t(`org.billing.features.${f}`),
    })),
  ];
}

/**
 * The same as names and values, for a comparison side by side. Unlike `planContents` every plan has every row, also
 * for what it does not include: then the value is false.
 */
export function planRows(
  t: Translate,
  locale: UiLocale,
  p: Pick<PlanDefinition, 'limits' | 'features'>,
): {
  key: Exclude<keyof PlanLimits | keyof PlanDefinition['features'], 'removeBadge'> | 'badge';
  name: string;
  value: string | boolean;
}[] {
  const l = p.limits;
  const none = t('org.billing.rows.none');
  const values = {
    sites: t('org.billing.unit.count', { n: l.sites }),
    customDomains: l.customDomains ? t('org.billing.unit.count', { n: l.customDomains }) : none,
    members: t('org.billing.unit.people', { n: l.members }),
    storageMb: formatStorage(l.storageMb, locale),
    languages: t('org.billing.rows.languagesValue', { n: l.languages }),
    aiMonthlyBudgetYen: l.aiMonthlyBudgetYen
      ? t('org.billing.rows.aiValue', { yen: l.aiMonthlyBudgetYen })
      : none,
    badge: t(`org.billing.rows.${p.features.removeBadge ? 'badgeHidden' : 'badgeShown'}`),
    approvals: p.features.approvals,
    auditLog: p.features.auditLog,
    extensions: p.features.extensions,
  };
  return (Object.keys(values) as (keyof typeof values)[]).map((key) => ({
    key,
    name: t(`org.billing.rows.${key}`),
    value: values[key],
  }));
}
