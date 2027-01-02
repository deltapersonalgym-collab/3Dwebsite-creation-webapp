import type { BillingInterval, PaidPlanKey } from './plans';

/**
 * Proposed list prices in yen, consumption tax included.
 *
 * Only `billing setup` (it creates the Stripe Prices) and the fake Stripe of the tests read them. Everything a
 * customer sees or pays comes from the Stripe Price (T-57). To change a price after launch, change it in Stripe.
 */
export const LIST_PRICES_JPY: Record<PaidPlanKey, Record<BillingInterval, number>> = {
  personal: { month: 1_980, year: 17_760 },
  team: { month: 7_980, year: 71_760 },
};

/**
 * The Stripe products of the plans. The name stands on the payment page, the invoice and the receipt, so it names the
 * service too.
 */
export const STRIPE_PRODUCTS: Record<PaidPlanKey, { id: string; name: string }> = {
  personal: { id: 'voxigon_personal', name: 'voxigon Personal' },
  team: { id: 'voxigon_team', name: 'voxigon Team' },
};
