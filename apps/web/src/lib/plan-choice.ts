import {
  isBillingInterval,
  isPaidPlanKey,
  type BillingInterval,
  type PaidPlanKey,
} from '@/server/billing/plans';

/** The plan somebody chose on the pricing page. It travels in the address, through sign-up to the billing page. */
export interface PlanChoice {
  plan: PaidPlanKey;
  every: BillingInterval;
}

type Query = Record<string, string | string[] | undefined>;

export const planChoice = ({ plan, every }: Query): PlanChoice | null =>
  isPaidPlanKey(plan) ? { plan, every: isBillingInterval(every) ? every : 'month' } : null;

export const withChoice = (path: string, { plan, every }: PlanChoice) =>
  `${path}?plan=${plan}&every=${every}`;

/** The choice in an address that a login page leads to afterwards. */
export const choiceIn = (next: string): PlanChoice | null =>
  planChoice(Object.fromEntries(new URL(next, 'http://voxigon').searchParams));
