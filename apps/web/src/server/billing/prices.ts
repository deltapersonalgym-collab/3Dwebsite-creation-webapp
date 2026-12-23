import { getConfig, type AppConfig } from '../config';
import { AppError } from '../errors';
import { log } from '../log';
import { billingManaged, stripeClient } from './connection';
import {
  BILLING_INTERVALS,
  PAID_PLAN_KEYS,
  type BillingInterval,
  type PaidPlanKey,
  type PlanKey,
} from './plans';
import type { StripePrice } from './stripe';

/**
 * Prices as Stripe states them (T-57). A page never waits long for Stripe and never breaks without it:
 *
 * - A known price is shown at once. After 10 minutes it is fetched again in the background, and if that fails the known
 *   price stays. This is safe because the amount of a Stripe Price can never change (another amount is another Price,
 *   with another ID in our configuration).
 * - Without a known price the first request waits up to 3 seconds. After a failure the state is `unavailable` and the
 *   next attempt comes 30 seconds later at the earliest.
 */

export interface PlanPrice {
  /** In yen */
  amount: number;
  currency: 'jpy';
  interval: BillingInterval;
  taxBehavior: 'inclusive' | 'exclusive' | 'unspecified';
}

/**
 * - available: the amount to show
 * - unavailable: Stripe did not answer, or the configured Price cannot be sold. Say so and offer no purchase
 * - not_offered: no Price is configured for this interval (yearly billing is optional)
 */
export type PriceState =
  | ({ state: 'available' } & PlanPrice)
  | { state: 'unavailable' }
  | { state: 'not_offered' };

export type PlanPrices = Record<PaidPlanKey, Record<BillingInterval, PriceState>>;

const FRESH_MS = 10 * 60_000;
const RETRY_MS = 30_000;
const TIMEOUT_MS = 3_000;

function configuredPrices(
  config: AppConfig,
): Record<PaidPlanKey, Record<BillingInterval, string | undefined>> {
  return {
    personal: {
      month: config.STRIPE_PRICE_PERSONAL_MONTHLY,
      year: config.STRIPE_PRICE_PERSONAL_YEARLY,
    },
    team: { month: config.STRIPE_PRICE_TEAM_MONTHLY, year: config.STRIPE_PRICE_TEAM_YEARLY },
  };
}

/** The plan and interval that a Stripe Price sells. null: not one of our prices */
export function planForPrice(
  priceId: string | null | undefined,
  config: AppConfig = getConfig(),
): { plan: PaidPlanKey; interval: BillingInterval } | null {
  if (!priceId) return null;
  const ids = configuredPrices(config);
  for (const plan of PAID_PLAN_KEYS)
    for (const interval of BILLING_INTERVALS)
      if (ids[plan][interval] === priceId) return { plan, interval };
  return null;
}

/**
 * A Price is only sold as what we announce: active, in yen, once per interval. `running`: it is not for sale but the
 * price of a contract, which goes on after the Price is archived.
 */
export function priceProblem(
  p: StripePrice,
  interval: BillingInterval,
  running = false,
): string | null {
  if (!p.active && !running) return 'inactive';
  if (p.unit_amount == null) return 'no_amount';
  if (p.currency !== 'jpy') return `currency_${p.currency}`;
  if (p.recurring?.interval !== interval || p.recurring.interval_count !== 1)
    return `interval_${p.recurring?.interval_count ?? 0}_${p.recurring?.interval ?? 'none'}`;
  return null;
}

function toPriceState(p: StripePrice, interval: BillingInterval, running = false): PriceState {
  const problem = priceProblem(p, interval, running);
  if (problem) {
    log.warn('billing.price_unusable', { priceId: p.id, expected: interval, problem });
    return { state: 'unavailable' };
  }
  return {
    state: 'available',
    amount: p.unit_amount!,
    currency: 'jpy',
    interval,
    taxBehavior: p.tax_behavior ?? 'unspecified',
  };
}

interface CachedPrice {
  known: PriceState | null;
  /** When `known` was fetched */
  at: number;
  /** After a failure: not before this time */
  retryAt: number;
  loading: Promise<PriceState> | null;
}
const cache = new Map<string, CachedPrice>();

export function resetPriceCacheForTests() {
  cache.clear();
}

function entryFor(id: string, config: AppConfig): CachedPrice {
  const key = `${config.STRIPE_API_BASE}|${id}`;
  let e = cache.get(key);
  if (!e) cache.set(key, (e = { known: null, at: 0, retryAt: 0, loading: null }));
  return e;
}

/** Fetch a price into the cache. Requests that come meanwhile share the same fetch. Never throws */
function refresh(
  e: CachedPrice,
  id: string,
  interval: BillingInterval,
  config: AppConfig,
  now: number,
  running: boolean,
): Promise<PriceState> {
  e.loading ??= stripeClient(config, { timeoutMs: TIMEOUT_MS, maxAttempts: 1 })
    .retrievePrice(id)
    .then((p) => {
      e.known = toPriceState(p, interval, running);
      e.at = now;
      return e.known;
    })
    .catch((err: unknown) => {
      log.warn('billing.price_unavailable', { priceId: id, err: String(err) });
      e.retryAt = now + RETRY_MS;
      return e.known ?? { state: 'unavailable' as const };
    })
    .finally(() => {
      e.loading = null;
    });
  return e.loading;
}

async function priceState(
  id: string | undefined,
  interval: BillingInterval,
  config: AppConfig,
  now: number,
  running = false,
): Promise<PriceState> {
  // Only yearly billing is optional. A missing monthly price is a mistake in the settings, not an offer we do not make
  if (!id) return { state: interval === 'year' ? 'not_offered' : 'unavailable' };
  const e = entryFor(id, config);
  if (e.known) {
    if (now - e.at >= FRESH_MS && now >= e.retryAt)
      void refresh(e, id, interval, config, now, running);
    return e.known;
  }
  if (now < e.retryAt) return { state: 'unavailable' };
  return refresh(e, id, interval, config, now, running);
}

/** The prices of all plans with a price. Never throws. `now` is for tests */
export async function getPlanPrices(
  config: AppConfig = getConfig(),
  now: number = Date.now(),
): Promise<PlanPrices> {
  const ids = billingManaged(config) ? configuredPrices(config) : null;
  const [pm, py, tm, ty] = await Promise.all([
    priceState(ids?.personal.month, 'month', config, now),
    priceState(ids?.personal.year, 'year', config, now),
    priceState(ids?.team.month, 'month', config, now),
    priceState(ids?.team.year, 'year', config, now),
  ]);
  return { personal: { month: pm, year: py }, team: { month: tm, year: ty } };
}

/**
 * The price of a running contract if it is not a listed one: after a price change a contract keeps the price it began
 * with. The screen has to show that amount, because it is the one that is charged (T-57). null: a listed price
 */
export async function unlistedContractPrice(
  contract: { priceId: string | null | undefined; interval: BillingInterval | null },
  config: AppConfig = getConfig(),
): Promise<PriceState | null> {
  const { priceId, interval } = contract;
  if (!priceId || !interval || planForPrice(priceId, config)) return null;
  return priceState(priceId, interval, config, Date.now(), true);
}

/** Prices of any plan for a screen. null: the plan has no list price (Free costs nothing, Enterprise is a contract) */
export function pricesOf(
  plan: PlanKey,
  prices: PlanPrices,
): Record<BillingInterval, PriceState> | null {
  return plan === 'personal' || plan === 'team' ? prices[plan] : null;
}

/**
 * The price to put into a purchase or a change. Unlike the prices on a page it is never guessed: an unknown price is
 * fetched with the usual patience, and a failure of Stripe reaches the caller.
 */
export async function sellablePrice(
  plan: PaidPlanKey,
  interval: BillingInterval,
  config: AppConfig = getConfig(),
): Promise<{ id: string } & PlanPrice> {
  const id = configuredPrices(config)[plan][interval];
  const refused = () =>
    new AppError(
      503,
      'price_unavailable',
      'このプランの料金を確かめられないため、申し込みを始めませんでした。料金は請求していません。時間をおいて、もう一度お試しください',
      { plan, interval },
    );
  if (!id) throw refused();
  const e = entryFor(id, config);
  if (e.known?.state !== 'available') {
    e.known = toPriceState(await stripeClient(config).retrievePrice(id), interval);
    e.at = Date.now();
  }
  if (e.known.state !== 'available') throw refused();
  const { amount, currency, taxBehavior } = e.known;
  return { id, amount, currency, interval, taxBehavior };
}
