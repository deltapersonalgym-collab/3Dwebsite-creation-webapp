/**
 * What the pricing page shows (T-97, T-57). It needs no session, no cookies and no database, so any page can call it.
 * Limits and features come from the code, amounts from Stripe by way of the cached prices (prices.ts): a visit costs no
 * request to Stripe, and without Stripe the last known price stays or the state is `unavailable`.
 */
import type { UiLocale } from '@/i18n/locales';
import { messagesFor } from '@/i18n/messages';
import { money, perMonthText, planContents, priceText } from '@/i18n/plan-text';
import { createTranslator, type Translate } from '@/i18n/t';
import { getConfig, type AppConfig } from '../config';
import {
  offeredLimits,
  PLAN_KEYS,
  PLANS,
  type PlanFeature,
  type PlanKey,
  type PlanLimits,
} from './plans';
import { getPlanPrices, pricesOf, type PlanPrice, type PriceState } from './prices';

export type PublicPrice =
  | ({
      state: 'available';
      /** "￥1,980／月（税込）" */
      text: string;
      /** The monthly share of a yearly price, if it is a whole number */
      perMonthText: string | null;
    } & PlanPrice)
  /** Show the text instead of an amount, and do not guess one */
  | { state: 'unavailable'; text: string }
  /** This plan is sold without yearly payment: hide the choice */
  | { state: 'not_offered' };

export interface PublicPlan {
  key: PlanKey;
  /** The same in every language */
  name: string;
  limits: PlanLimits;
  features: Record<PlanFeature, boolean>;
  /** Limits and features in words. The same order for every plan, so that they can be compared line by line */
  contents: { key: string; text: string }[];
  price:
    | { kind: 'free'; text: string }
    /** Agreed individually: link to /enterprise */
    | { kind: 'contract'; text: string }
    | {
        kind: 'listed';
        month: PublicPrice;
        year: PublicPrice;
        /** How much less one yearly payment is than twelve monthly ones. null: no yearly price, or not less */
        yearlySaving: { amount: number; text: string } | null;
      };
}

export async function getPublicPlans(
  locale: UiLocale,
  config: AppConfig = getConfig(),
): Promise<PublicPlan[]> {
  const t = createTranslator(messagesFor(locale), locale);
  const prices = await getPlanPrices(config);
  return PLAN_KEYS.map((key) => {
    const { name, features } = PLANS[key];
    const limits = offeredLimits(key, config.AI_FREE_ALLOWANCE_YEN ?? 0);
    const listed = pricesOf(key, prices);
    return {
      key,
      name,
      limits,
      features,
      contents: planContents(t, locale, { limits, features }),
      price: listed
        ? {
            kind: 'listed',
            month: publicPrice(t, locale, listed.month),
            year: publicPrice(t, locale, listed.year),
            yearlySaving: yearlySaving(t, locale, listed.month, listed.year),
          }
        : key === 'free'
          ? { kind: 'free', text: t('org.billing.freePrice') }
          : { kind: 'contract', text: t('org.billing.contractPrice') },
    };
  });
}

function publicPrice(t: Translate, locale: UiLocale, p: PriceState): PublicPrice {
  if (p.state === 'available')
    return { ...p, text: priceText(t, locale, p), perMonthText: perMonthText(t, locale, p) };
  if (p.state === 'unavailable') return { ...p, text: t('org.billing.priceUnavailable') };
  return p;
}

/** Computed from the two prices, so that it is never a claim of its own. Prices with and without tax do not compare */
function yearlySaving(t: Translate, locale: UiLocale, month: PriceState, year: PriceState) {
  if (month.state !== 'available' || year.state !== 'available') return null;
  if (month.taxBehavior !== year.taxBehavior) return null;
  const amount = month.amount * 12 - year.amount;
  if (amount <= 0) return null;
  return {
    amount,
    text: t('org.billing.yearlySaving', { amount: money(amount, year.currency, locale) }),
  };
}
