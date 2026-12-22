import { PLANS, type BillingInterval, type PlanKey, type PlanLimits } from '@/server/billing/plans';
import { formatNumber } from './format';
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
export function overLimitText(t: Translate, over: readonly OverLimit[]): string {
  return over
    .map((o) => t(`org.billing.over.${o.limit}`, { used: Math.ceil(o.current), max: o.max }))
    .join(t('org.billing.listSeparator'));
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
  });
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
