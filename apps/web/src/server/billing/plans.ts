/**
 * Plans: limits and features (M08, T-97).
 *
 * - No amounts here. The amount shown to a customer always comes from the Stripe Price (T-57), so that the screen
 *   and the invoice cannot disagree.
 * - Every plan is at least as good as the plan below it in every row (plans.test.ts asserts the whole ordering).
 * - `aiMonthlyBudgetYen` is the model cost we accept per organization and month. For the plans with a price it stays
 *   inside the monthly revenue of the plan, yearly billing included (T-98).
 *
 * This file has no imports on purpose: the browser code uses the keys and the ordering too.
 */

export const PLAN_KEYS = ['free', 'personal', 'team', 'enterprise'] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];
/** Plans a customer buys in the product. Enterprise is a manual contract and has no Stripe Price. */
export const PAID_PLAN_KEYS = ['personal', 'team'] as const;
export type PaidPlanKey = (typeof PAID_PLAN_KEYS)[number];

/** Billing intervals, named like Stripe's `recurring.interval` */
export const BILLING_INTERVALS = ['month', 'year'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export interface PlanLimits {
  /** Sites, archived ones excluded */
  sites: number;
  /** Custom domains over all sites of the organization */
  customDomains: number;
  /** Members, open invitations included */
  members: number;
  /** Stored assets in MB */
  storageMb: number;
  /** Languages of one site, its default language included */
  languages: number;
  /** Model cost per calendar month in yen */
  aiMonthlyBudgetYen: number;
}
export const LIMIT_KEYS = [
  'sites',
  'customDomains',
  'members',
  'storageMb',
  'languages',
  'aiMonthlyBudgetYen',
] as const satisfies readonly (keyof PlanLimits)[];

/**
 * Features that a plan switches on.
 *
 * - removeBadge: published pages carry no "Made with voxigon" badge
 * - approvals: the organization can require an approval before publishing
 * - auditLog: view and export of the audit log
 * - extensions: install and update extensions
 *
 * The rule for all of them: switching a feature on needs the plan. What is already in force is never switched off by a
 * downgrade. The services apply it (services/members.ts, services/audit-log.ts, services/extensions.ts).
 */
export const PLAN_FEATURES = ['removeBadge', 'approvals', 'auditLog', 'extensions'] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

export interface PlanDefinition {
  key: PlanKey;
  /** The same name in every language */
  name: string;
  limits: PlanLimits;
  features: Record<PlanFeature, boolean>;
}

export const PLANS: Record<PlanKey, PlanDefinition> = {
  free: {
    key: 'free',
    name: 'Free',
    limits: {
      sites: 1,
      customDomains: 0,
      members: 3,
      storageMb: 500,
      languages: 1,
      aiMonthlyBudgetYen: 100,
    },
    features: { removeBadge: false, approvals: false, auditLog: false, extensions: false },
  },
  personal: {
    key: 'personal',
    name: 'Personal',
    limits: {
      sites: 3,
      customDomains: 1,
      members: 5,
      storageMb: 5_000,
      languages: 3,
      aiMonthlyBudgetYen: 500,
    },
    features: { removeBadge: true, approvals: false, auditLog: false, extensions: false },
  },
  team: {
    key: 'team',
    name: 'Team',
    limits: {
      sites: 20,
      customDomains: 20,
      members: 30,
      storageMb: 50_000,
      languages: 3,
      aiMonthlyBudgetYen: 3_000,
    },
    features: { removeBadge: true, approvals: true, auditLog: true, extensions: true },
  },
  enterprise: {
    key: 'enterprise',
    name: 'Enterprise',
    // The starting point of a contract. Operators set other values per organization (`limitOverrides`)
    limits: {
      sites: 100,
      customDomains: 100,
      members: 300,
      storageMb: 500_000,
      languages: 3,
      aiMonthlyBudgetYen: 20_000,
    },
    features: { removeBadge: true, approvals: true, auditLog: true, extensions: true },
  },
};

export const ALL_FEATURES: Record<PlanFeature, boolean> = {
  removeBadge: true,
  approvals: true,
  auditLog: true,
  extensions: true,
};

/** Limits of a deployment that does not manage contracts (BILLING_DRIVER=none: development, tests, demo staging) */
export function unmanagedLimits(aiMonthlyBudgetYen: number): PlanLimits {
  return {
    sites: Number.MAX_SAFE_INTEGER,
    customDomains: Number.MAX_SAFE_INTEGER,
    members: Number.MAX_SAFE_INTEGER,
    storageMb: Number.MAX_SAFE_INTEGER,
    languages: Number.MAX_SAFE_INTEGER,
    aiMonthlyBudgetYen,
  };
}

const includes = (list: readonly string[], v: unknown) => typeof v === 'string' && list.includes(v);
export const isPlanKey = (v: unknown): v is PlanKey => includes(PLAN_KEYS, v);
export const isPaidPlanKey = (v: unknown): v is PaidPlanKey => includes(PAID_PLAN_KEYS, v);
export const isBillingInterval = (v: unknown): v is BillingInterval =>
  includes(BILLING_INTERVALS, v);

/** Position in the Free → Enterprise order. A higher number is a higher plan */
export const planRank = (plan: PlanKey): number => PLAN_KEYS.indexOf(plan);

/** The lowest plan that includes the feature */
export function requiredPlanForFeature(feature: PlanFeature): PlanKey {
  return PLAN_KEYS.find((k) => PLANS[k].features[feature])!;
}

/** The lowest plan above `plan` whose limit holds `needed`. null: no listed plan does (an individual contract) */
export function requiredPlanForLimit(
  plan: PlanKey,
  key: keyof PlanLimits,
  needed: number,
): PlanKey | null {
  return (
    PLAN_KEYS.find((k) => planRank(k) > planRank(plan) && PLANS[k].limits[key] >= needed) ?? null
  );
}

/**
 * Limits agreed with one Enterprise customer. Missing keys keep the value of the plan. The AI budget is not among them:
 * it has its own column for every organization (`organizations.ai_monthly_budget_yen`), and two places would disagree.
 */
export const OVERRIDABLE_LIMITS = [
  'sites',
  'customDomains',
  'members',
  'storageMb',
  'languages',
] as const satisfies readonly (keyof PlanLimits)[];
export type LimitOverrides = Partial<Record<(typeof OVERRIDABLE_LIMITS)[number], number>>;

/** Keep the known keys with a usable number (the column is JSON and is also edited by hand) */
export function parseLimitOverrides(raw: unknown): LimitOverrides {
  const out: LimitOverrides = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const key of OVERRIDABLE_LIMITS) {
    const v = (raw as Record<string, unknown>)[key];
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) out[key] = v;
  }
  return out;
}

/** Limits in force for a plan. Only Enterprise takes the values agreed per organization */
export function limitsFor(plan: PlanKey, overrides?: unknown): PlanLimits {
  return plan === 'enterprise'
    ? { ...PLANS.enterprise.limits, ...parseLimitOverrides(overrides) }
    : PLANS[plan].limits;
}

/** Limits as the screens show them. Without AI in the product (null) there is no line about it */
export type ShownLimits = Omit<PlanLimits, 'aiMonthlyBudgetYen'> & {
  aiMonthlyBudgetYen: number | null;
};

/**
 * What a plan offers on this deployment, for plan cards and the pricing page. AI on Free is charged to the allowance of
 * the person who asks (D-13), so one person gets the smaller of the allowance and the limit of the plan. Without an
 * allowance (0) Free has no AI, and no page may promise any. `freeAiYen` is null where the product has no AI at all.
 */
export function offeredLimits(plan: PlanKey, freeAiYen: number | null): ShownLimits {
  const { limits } = PLANS[plan];
  if (freeAiYen === null) return { ...limits, aiMonthlyBudgetYen: null };
  return plan === 'free'
    ? { ...limits, aiMonthlyBudgetYen: Math.min(limits.aiMonthlyBudgetYen, freeAiYen) }
    : limits;
}

/**
 * When a change of plan or interval takes effect.
 *
 * - `immediate`: the same or a higher plan, without going from yearly to monthly. Stripe credits the unused time,
 *   charges the difference now and the customer gets the plan now.
 * - `period_end`: a lower plan, or yearly → monthly. The customer has paid for the current period, so it runs to its
 *   end and nothing is charged now. A direct change would leave them with a credit balance instead of the time they
 *   bought.
 */
export type PlanChangeTiming = 'immediate' | 'period_end';
export function planChangeTiming(
  from: { plan: PlanKey; interval: BillingInterval },
  to: { plan: PaidPlanKey; interval: BillingInterval },
): PlanChangeTiming {
  if (planRank(to.plan) < planRank(from.plan)) return 'period_end';
  if (from.interval === 'year' && to.interval === 'month') return 'period_end';
  return 'immediate';
}
