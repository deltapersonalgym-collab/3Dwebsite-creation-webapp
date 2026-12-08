/**
 * 契約のプランと上限（M08）。
 *
 * - 金額はここに持たない。決済サービスの価格（Stripe の Price）を正とし、画面にはその金額・税の扱いを表示する
 *   （表示と請求を一致させるため。T-57）。
 * - 上限の値は製品責任者の決定（D-10）までの仮の値。変えるときはこのファイルと利用者向けの説明を同じ変更で直す。
 */

export const PLAN_KEYS = ['free', 'starter', 'business'] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];
/** 有料のプラン（決済サービスで申し込む） */
export const PAID_PLAN_KEYS = ['starter', 'business'] as const;
export type PaidPlanKey = (typeof PAID_PLAN_KEYS)[number];

export interface PlanLimits {
  /** サイトの数 */
  sites: number;
  /** 独自ドメインの数（組織の全サイトの合計） */
  customDomains: number;
  /** メンバー（招待中を含む）の数 */
  members: number;
  /** 素材の保存容量（MB） */
  storageMb: number;
  /** AI の月間の原価の上限（円） */
  aiMonthlyBudgetYen: number;
}

export interface PlanDefinition {
  key: PlanKey;
  name: string;
  description: string;
  limits: PlanLimits;
}

export const PLANS: Record<PlanKey, PlanDefinition> = {
  free: {
    key: 'free',
    name: '無料',
    description: '1つのサイトを作り、サブドメインで公開して試せます。',
    limits: { sites: 1, customDomains: 0, members: 3, storageMb: 500, aiMonthlyBudgetYen: 300 },
  },
  starter: {
    key: 'starter',
    name: 'スタンダード',
    description: '小さな事業のサイトを独自ドメインで公開・運用します。',
    limits: { sites: 3, customDomains: 1, members: 5, storageMb: 5_000, aiMonthlyBudgetYen: 3_000 },
  },
  business: {
    key: 'business',
    name: 'ビジネス',
    description: '複数のサイト・ブランドと、チームでの運用に。',
    limits: {
      sites: 20,
      customDomains: 20,
      members: 30,
      storageMb: 50_000,
      aiMonthlyBudgetYen: 20_000,
    },
  },
};

/** 契約の管理をしない配備（BILLING_DRIVER=none。開発・試験・決済の未設定のステージング）の上限 */
export function unmanagedLimits(aiMonthlyBudgetYen: number): PlanLimits {
  return {
    sites: Number.MAX_SAFE_INTEGER,
    customDomains: Number.MAX_SAFE_INTEGER,
    members: Number.MAX_SAFE_INTEGER,
    storageMb: Number.MAX_SAFE_INTEGER,
    aiMonthlyBudgetYen,
  };
}

export const isPlanKey = (v: unknown): v is PlanKey =>
  typeof v === 'string' && (PLAN_KEYS as readonly string[]).includes(v);
export const isPaidPlanKey = (v: unknown): v is PaidPlanKey =>
  typeof v === 'string' && (PAID_PLAN_KEYS as readonly string[]).includes(v);

/** 上限の表示（制限なしは「制限なし」） */
export function limitLabel(n: number, unit: string): string {
  return n >= Number.MAX_SAFE_INTEGER ? '制限なし' : `${n.toLocaleString('ja-JP')}${unit}`;
}
