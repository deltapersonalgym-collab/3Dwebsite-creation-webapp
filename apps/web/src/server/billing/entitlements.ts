import { eq } from 'drizzle-orm';
import { getConfig, type AppConfig } from '../config';
import { billingAccounts, organizations, type BillingAccount } from '../db/schema';
import type { Tx } from '../db/tenant';
import { AppError } from '../errors';
import { planErrorText } from '../i18n-errors';
import { textsFor } from '../texts';
import {
  ALL_FEATURES,
  isPlanKey,
  limitsFor,
  PLANS,
  requiredPlanForFeature,
  requiredPlanForLimit,
  unmanagedLimits,
  type BillingInterval,
  type PlanFeature,
  type PlanKey,
  type PlanLimits,
} from './plans';

/**
 * 契約の状態（画面の表示と、公開・AI・追加の可否の判定に同じものを使う）。
 *
 * - unmanaged: 契約を管理しない配備（BILLING_DRIVER=none）。制限なし
 * - free: 有料の契約がない（Free プランの上限）
 * - active: 有料の契約中
 * - canceling: 解約の予約中（期間の終わりまで今のプラン）
 * - past_due: 支払いに失敗し、猶予期間中（今のプランのまま。支払い方法の更新を案内）
 * - restricted: 猶予を過ぎても未払い。公開・AI・追加を止める（公開中のサイトの配信と編集は続ける）
 * - ended: 有料の契約が終わった。公開サイトを止め、管理画面は閲覧のみ。保持期間の後にデータを削除する
 */
export type ContractState =
  | 'unmanaged'
  | 'free'
  | 'active'
  | 'canceling'
  | 'past_due'
  | 'restricted'
  | 'ended';

export interface Entitlements {
  state: ContractState;
  plan: PlanKey;
  /** Billing interval of the running subscription. null: Free or a manual contract */
  interval: BillingInterval | null;
  /** The plan that replaces this one when the period ends. What is added until then has to fit it as well */
  scheduledPlan: PlanKey | null;
  limits: PlanLimits;
  /** What the plan lets the organization switch on. A feature already in force stays in force without it */
  features: Record<PlanFeature, boolean>;
  /** Audit log entries up to this time stay readable without the `auditLog` feature */
  auditLogUntil: Date | null;
  source: 'stripe' | 'manual' | null;
  /** 公開・AI・サイト／ドメイン／メンバー／素材の追加を受け付ける */
  canGrow: boolean;
  /** 管理画面を閲覧のみにする（契約の終了後） */
  readOnly: boolean;
  /** 公開サイトを配信する */
  servesPublicSites: boolean;
  periodEnd: Date | null;
  /** 支払いの猶予の期限（past_due のとき） */
  graceUntil: Date | null;
  endedAt: Date | null;
  purgeAfter: Date | null;
  purged: boolean;
  /**
   * 組織の削除の予定日時（M09）。予定の間は契約の状態にかかわらず、管理画面を閲覧のみにし、
   * 公開サイトを止める（所有者は削除を取り消せる）
   */
  deletionScheduledFor: Date | null;
}

const PAID_STATUSES = new Set(['active', 'trialing']);
const RESTRICTED_STATUSES = new Set(['unpaid', 'paused']);

export function computeEntitlements(
  account: BillingAccount | null,
  opts: {
    driver: AppConfig['BILLING_DRIVER'];
    graceDays: number;
    defaultAiBudgetYen: number;
    /** 組織ごとの AI 上限の個別設定（運営者が設定。null はプランの値） */
    aiBudgetOverrideYen?: number | null;
    /** 組織の削除の予定（M09） */
    deletionScheduledFor?: Date | null;
    now?: Date;
  },
): Entitlements {
  const e = contractEntitlements(account, opts);
  if (!opts.deletionScheduledFor) return e;
  return {
    ...e,
    canGrow: false,
    readOnly: true,
    servesPublicSites: false,
    deletionScheduledFor: opts.deletionScheduledFor,
  };
}

function contractEntitlements(
  account: BillingAccount | null,
  opts: Parameters<typeof computeEntitlements>[1],
): Entitlements {
  const now = opts.now ?? new Date();
  const base = {
    interval: account?.billingInterval ?? null,
    scheduledPlan: account?.scheduledPlan ?? null,
    auditLogUntil: account?.auditLogUntil ?? null,
    source: account?.source ?? null,
    periodEnd: account?.currentPeriodEnd ?? null,
    graceUntil: null as Date | null,
    endedAt: account?.endedAt ?? null,
    purgeAfter: account?.purgeAfter ?? null,
    purged: !!account?.purgedAt,
    deletionScheduledFor: null,
  };
  const withBudget = (limits: PlanLimits): PlanLimits =>
    opts.aiBudgetOverrideYen != null
      ? { ...limits, aiMonthlyBudgetYen: opts.aiBudgetOverrideYen }
      : limits;

  if (opts.driver === 'none') {
    return {
      ...base,
      state: 'unmanaged',
      plan: 'enterprise',
      limits: unmanagedLimits(opts.aiBudgetOverrideYen ?? opts.defaultAiBudgetYen),
      features: ALL_FEATURES,
      canGrow: true,
      readOnly: false,
      servesPublicSites: true,
    };
  }

  const plan: PlanKey = account && isPlanKey(account.plan) ? account.plan : 'free';
  const make = (
    state: ContractState,
    p: PlanKey,
    flags: { canGrow: boolean; readOnly: boolean; servesPublicSites: boolean },
    extra: Partial<Entitlements> = {},
  ): Entitlements => ({
    ...base,
    state,
    plan: p,
    limits: withBudget(limitsFor(p, account?.limitOverrides)),
    features: PLANS[p].features,
    ...flags,
    ...extra,
  });
  const normal = { canGrow: true, readOnly: false, servesPublicSites: true };

  if (!account) return make('free', 'free', normal);
  if (account.purgedAt || (account.endedAt && !PAID_STATUSES.has(account.subscriptionStatus ?? '')))
    return make(
      'ended',
      'free',
      { canGrow: false, readOnly: true, servesPublicSites: false },
      { limits: { ...PLANS.free.limits, aiMonthlyBudgetYen: 0 } },
    );
  if (account.source === 'manual') return make(plan === 'free' ? 'free' : 'active', plan, normal);

  const status = account.subscriptionStatus ?? '';
  if (PAID_STATUSES.has(status))
    return make(account.cancelAtPeriodEnd ? 'canceling' : 'active', plan, normal);
  if (status === 'past_due') {
    const since = account.pastDueSince ?? now;
    const graceUntil = new Date(since.getTime() + opts.graceDays * 86_400_000);
    if (now < graceUntil) return make('past_due', plan, normal, { graceUntil });
    return make(
      'restricted',
      plan,
      { canGrow: false, readOnly: false, servesPublicSites: true },
      { graceUntil },
    );
  }
  if (RESTRICTED_STATUSES.has(status))
    return make('restricted', plan, { canGrow: false, readOnly: false, servesPublicSites: true });
  // 申込の支払いが済んでいない（incomplete）・期限切れ・契約なし
  return make('free', 'free', normal);
}

/** 組織の契約の状態を読む（組織スコープ・system どちらのトランザクションでも使える） */
export async function loadEntitlements(
  tx: Tx,
  orgId: string,
  config: AppConfig = getConfig(),
  now?: Date,
): Promise<Entitlements> {
  const [account] = await tx.select().from(billingAccounts).where(eq(billingAccounts.orgId, orgId));
  const [org] = await tx
    .select({
      budget: organizations.aiMonthlyBudgetYen,
      deletionScheduledFor: organizations.deletionScheduledFor,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  return computeEntitlements(account ?? null, {
    driver: config.BILLING_DRIVER,
    graceDays: config.BILLING_GRACE_DAYS,
    defaultAiBudgetYen: config.AI_MONTHLY_BUDGET_YEN,
    aiBudgetOverrideYen: org?.budget ?? null,
    deletionScheduledFor: org?.deletionScheduledFor ?? null,
    now,
  });
}

export const STATE_LABELS: Record<ContractState, string> = {
  unmanaged: '契約の管理なし',
  free: 'Free プラン',
  active: '契約中',
  canceling: '解約の予約中',
  past_due: 'お支払いの確認待ち',
  restricted: '利用を制限中（未払い）',
  ended: '契約終了',
};

/** 公開・AI・追加を止めている理由（画面とAPIのエラーで同じ文言を使う） */
export function growthBlockedError(e: Entitlements): AppError {
  if (e.deletionScheduledFor)
    return new AppError(
      409,
      'org_deletion_scheduled',
      '組織の削除が予定されているため、この操作はできません。続けて使う場合は、所有者が「組織の設定」から削除を取り消してください',
      { deletionScheduledFor: e.deletionScheduledFor.toISOString() },
    );
  if (e.state === 'ended')
    return new AppError(
      402,
      'contract_ended',
      '契約が終了しているため、この操作はできません。再開するには「契約・請求」からお申し込みください',
      { state: e.state },
    );
  return new AppError(402, 'payment_required', textsFor('ja').errors.payment_required, {
    state: e.state,
  });
}

/** 公開・AI・追加の前に呼ぶ */
export function assertCanGrow(e: Entitlements): void {
  if (!e.canGrow) throw growthBlockedError(e);
}

/** Limits that the server checks before something is added. The AI budget has its own accounting (services/ai.ts) */
export type LimitKey = 'sites' | 'customDomains' | 'members' | 'storageMb' | 'languages';

/** Details of a 402 `plan_limit`. The browser shows the upgrade prompt from them (components/UpgradePrompt.tsx) */
export interface PlanLimitDetails {
  limit: LimitKey;
  current: number;
  max: number;
  plan: PlanKey;
  /** The lowest plan that lifts the limit. null: more than any listed plan includes (an individual contract) */
  requiredPlan: PlanKey | null;
}
/** Details of a 402 `plan_feature` */
export interface PlanFeatureDetails {
  feature: PlanFeature;
  plan: PlanKey;
  requiredPlan: PlanKey;
}

/** 上限を超える追加を拒否する（current は追加前の量、adding は追加する量） */
export function assertWithinLimit(
  e: Entitlements,
  key: LimitKey,
  current: number,
  adding = 1,
): void {
  assertCanGrow(e);
  const max = e.limits[key];
  if (current + adding <= max) {
    assertFitsScheduledPlan(e, key, current, adding);
    return;
  }
  const details: PlanLimitDetails = {
    limit: key,
    current,
    max,
    plan: e.plan,
    requiredPlan: requiredPlanForLimit(e.plan, key, Math.ceil(current + adding)),
  };
  throw new AppError(402, 'plan_limit', planErrorText('ja', 'plan_limit', details)!, details);
}

/**
 * The limits are checked when a change to a lower plan is scheduled. Additions until that date have to respect them
 * too, or an organization could keep the usage of the higher plan for the price of the lower one.
 */
function assertFitsScheduledPlan(e: Entitlements, key: LimitKey, current: number, adding: number) {
  if (!e.scheduledPlan) return;
  const max = limitsFor(e.scheduledPlan)[key];
  if (current + adding <= max) return;
  const details = { limit: key, current, max, plan: e.scheduledPlan };
  throw new AppError(
    409,
    'plan_change_scheduled',
    planErrorText('ja', 'plan_change_scheduled', details)!,
    details,
  );
}

/**
 * What an upgrade prompt says about a feature that the plan does not include, or null. For screens that say so before
 * someone tries.
 */
export function missingFeature(e: Entitlements, feature: PlanFeature): PlanFeatureDetails | null {
  // Without a running contract the way back is a new subscription, not a higher plan
  if (e.features[feature] || e.state === 'ended' || e.deletionScheduledFor) return null;
  return { feature, plan: e.plan, requiredPlan: requiredPlanForFeature(feature) };
}

/**
 * Before a plan feature is switched on. Never call this for something that is already in force: a downgrade does not
 * switch features off.
 */
export function assertFeature(e: Entitlements, feature: PlanFeature): void {
  if (e.features[feature]) return;
  const details = missingFeature(e, feature);
  if (!details) throw growthBlockedError(e);
  throw new AppError(402, 'plan_feature', planErrorText('ja', 'plan_feature', details)!, details);
}
