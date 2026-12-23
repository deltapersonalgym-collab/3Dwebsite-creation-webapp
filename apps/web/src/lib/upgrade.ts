import type { BillingOverview } from '@/components/PlanChange';
import type { PlanFeatureDetails, PlanLimitDetails } from '@/server/billing/entitlements';
import {
  BILLING_INTERVALS,
  isPaidPlanKey,
  isPlanKey,
  planChangeTiming,
  planRank,
  requiredPlanForLimit,
  type BillingInterval,
  type PaidPlanKey,
  type PlanKey,
} from '@/server/billing/plans';

/** The decisions of the upgrade prompt (components/UpgradePrompt.tsx), apart from the screen */

/** Why the prompt opens: a limit or feature of the plan, or the AI usage of this month */
export type UpgradeNeed =
  | { about: 'plan'; details: PlanLimitDetails | PlanFeatureDetails; message: string | null }
  | { about: 'ai' | 'aiPaid'; message: string };

/** AI errors that a higher plan solves. `ai_free_allowance_unavailable`: no free AI is offered at the moment */
const AI_ERRORS = new Map<unknown, 'ai' | 'aiPaid'>([
  ['ai_budget_exceeded', 'ai'],
  ['ai_free_allowance_exhausted', 'ai'],
  ['ai_free_allowance_unavailable', 'aiPaid'],
]);

const isPlanDetails = (d: unknown): d is PlanLimitDetails | PlanFeatureDetails =>
  !!d &&
  typeof d === 'object' &&
  isPlanKey((d as { plan?: unknown }).plan) &&
  ('limit' in d || 'feature' in d);

/**
 * What stands behind a failed request, or null if a higher plan does not help. `reason` is the error of an API call,
 * the error of an AI run (`{code, message}`), or the plan details themselves if the page knows them already.
 */
export function upgradeNeed(reason: unknown): UpgradeNeed | null {
  if (!reason || typeof reason !== 'object') return null;
  if (isPlanDetails(reason)) return { about: 'plan', details: reason, message: null };
  const { code, message, details } = reason as Record<string, unknown>;
  const text = typeof message === 'string' ? message : null;
  if ((code === 'plan_limit' || code === 'plan_feature') && isPlanDetails(details))
    return { about: 'plan', details, message: text };
  const about = AI_ERRORS.get(code);
  return about && text ? { about, message: text } : null;
}

type PlanCard = BillingOverview['plans'][number];

export type UpgradeOffer =
  /** This deployment does not sell plans */
  | { kind: 'none' }
  /** The plan is already high enough: bought in another window, or by another owner */
  | { kind: 'upgraded'; plan: PlanKey }
  /** An individual contract. Changes go through us */
  | { kind: 'manual' }
  /** More than the listed plans include */
  | { kind: 'contact' }
  | {
      kind: 'plan';
      plan: PlanCard & { key: PaidPlanKey };
      /** Intervals to choose from, and the one to start with */
      intervals: BillingInterval[];
      interval: BillingInterval;
      /**
       * - checkout: the first subscription, on the payment page of Stripe
       * - change: a running subscription changes, after a preview of the amount
       * - ask: only an owner may do that
       * - canceling, unpaid: the running contract has to be put in order first
       */
      way: 'checkout' | 'change' | 'ask' | 'canceling' | 'unpaid';
    };

export function upgradeOffer(o: BillingOverview, need: UpgradeNeed): UpgradeOffer {
  const a = o.account;
  if (!o.managed) return { kind: 'none' };
  const required =
    need.about === 'plan'
      ? need.details.requiredPlan
      : requiredPlanForLimit(a.plan, 'aiMonthlyBudgetYen', (a.limits.aiMonthlyBudgetYen ?? 0) + 1);
  if (need.about === 'plan' && required && planRank(a.plan) >= planRank(required))
    return { kind: 'upgraded', plan: a.plan };
  if (a.source === 'manual') return { kind: 'manual' };
  const plan = o.plans.find((p) => p.key === required);
  if (!plan || !isPaidPlanKey(plan.key)) return { kind: 'contact' };

  const to = plan.key;
  const from = a.interval ? { plan: a.plan, interval: a.interval } : null;
  const offered = BILLING_INTERVALS.filter((i) => plan.prices?.[i].state !== 'not_offered');
  // From yearly to monthly payment the change waits for the end of the paid year. That does not help now, so it is
  // only offered if there is nothing else
  const atOnce = offered.filter(
    (interval) => !from || planChangeTiming(from, { plan: to, interval }) === 'immediate',
  );
  const intervals = atOnce.length > 0 ? atOnce : offered;
  const way = !o.canManage
    ? 'ask'
    : a.state === 'canceling'
      ? 'canceling'
      : a.state === 'past_due' || a.state === 'restricted'
        ? 'unpaid'
        : a.state === 'active'
          ? 'change'
          : 'checkout';
  return {
    kind: 'plan',
    plan: { ...plan, key: to },
    intervals,
    interval: from && intervals.includes(from.interval) ? from.interval : intervals[0]!,
    way,
  };
}
