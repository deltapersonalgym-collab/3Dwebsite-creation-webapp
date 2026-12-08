import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { EditOp, SiteDocument } from '@mirai/site-schema';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

// ---------------------------------------------------------------------------
// 非同期ジョブ（M01）。生成・公開ビルド等の記録を兼ねる。
// ---------------------------------------------------------------------------
export const jobStatus = pgEnum('job_status', [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
]);

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 組織に属するジョブは組織IDを持つ。システムジョブはnull。 */
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    status: jobStatus('status').notNull().default('queued'),
    priority: integer('priority').notNull().default(100),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    timeoutMs: integer('timeout_ms').notNull().default(60_000),
    runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
    lockedBy: text('locked_by'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    cancelRequested: boolean('cancel_requested').notNull().default(false),
    /** 重複送信の抑止キー。同じ type + キーのジョブは1件だけ作られる。 */
    idempotencyKey: text('idempotency_key'),
    result: jsonb('result').$type<unknown>(),
    lastError: jsonb('last_error').$type<{ message: string; code?: string; retryable?: boolean }>(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('jobs_type_idempotency_key_uq')
      .on(t.type, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('jobs_claim_idx').on(t.status, t.priority, t.runAt),
    index('jobs_org_idx').on(t.orgId, t.createdAt),
  ],
);

export type Job = typeof jobs.$inferSelect;

// ---------------------------------------------------------------------------
// アカウント（M02）
// ---------------------------------------------------------------------------
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** 小文字に正規化して保存する */
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
  ...timestamps,
});
export type User = typeof users.$inferSelect;

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** トークン本体は保存せず SHA-256 のみ保存する */
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const authTokenKind = pgEnum('auth_token_kind', ['password_reset', 'email_verify']);

export const authTokens = pgTable('auth_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: authTokenKind('kind').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** ログイン試行などの回数制限（複数インスタンスで共有するためDBに置く）。 */
export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
  count: integer('count').notNull(),
});

// ---------------------------------------------------------------------------
// 組織（M02）。以下の組織データは行レベルセキュリティ（RLS）でも分離する。
// ---------------------------------------------------------------------------
export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  settings: jsonb('settings')
    .$type<{ timezone: string; currency: string; locale: 'ja-JP' }>()
    .notNull()
    .default({ timezone: 'Asia/Tokyo', currency: 'JPY', locale: 'ja-JP' }),
  /** AI生成の月間上限（円）。null は配備設定の既定値（AI_MONTHLY_BUDGET_YEN）を使う。M08 で契約プランから設定する。 */
  aiMonthlyBudgetYen: integer('ai_monthly_budget_yen'),
  ...timestamps,
});
export type Organization = typeof organizations.$inferSelect;

export const memberRole = pgEnum('member_role', [
  'owner',
  'admin',
  'editor',
  'approver',
  'publisher',
  'viewer',
]);
export type MemberRole = (typeof memberRole.enumValues)[number];

export const memberships = pgTable(
  'memberships',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: memberRole('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] }), index('memberships_user_idx').on(t.userId)],
);

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: memberRole('role').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('invitations_org_idx').on(t.orgId)],
);

// ---------------------------------------------------------------------------
// サイトと版（M02）
// ---------------------------------------------------------------------------
export const sites = pgTable(
  'sites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    /** 編集中の最新版（下書きの先頭）。編集は基準版がこれと一致するときだけ受け付ける。 */
    draftRevisionId: uuid('draft_revision_id'),
    draftRevisionNumber: integer('draft_revision_number').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex('sites_org_slug_uq').on(t.orgId, t.slug)],
);
export type Site = typeof sites.$inferSelect;

export const revisionSource = pgEnum('revision_source', [
  'create',
  'manual',
  'ai',
  'restore',
  'undo',
  'import',
  'migration',
]);

export const siteRevisions = pgTable(
  'site_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    parentRevisionId: uuid('parent_revision_id'),
    schemaVersion: integer('schema_version').notNull(),
    document: jsonb('document').$type<SiteDocument>().notNull(),
    /** この版を作った操作と逆操作（取り消しに使う）。復元・作成では空。 */
    ops: jsonb('ops').$type<EditOp[]>().notNull().default([]),
    inverseOps: jsonb('inverse_ops').$type<EditOp[]>().notNull().default([]),
    targets: text('targets').array().notNull().default([]),
    source: revisionSource('source').notNull(),
    summary: text('summary').notNull().default(''),
    authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    restoredFromRevisionId: uuid('restored_from_revision_id'),
    undoOfRevisionId: uuid('undo_of_revision_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('site_revisions_site_number_uq').on(t.siteId, t.number),
    index('site_revisions_org_idx').on(t.orgId),
  ],
);
export type SiteRevision = typeof siteRevisions.$inferSelect;

// ---------------------------------------------------------------------------
// 事業情報（M02）。各項目に出典と確認状態を持つ。
// ---------------------------------------------------------------------------
export const factCategory = pgEnum('fact_category', [
  'company',
  'contact',
  'location',
  'audience',
  'offering',
  'goal',
  'proof',
  'pricing',
  'other',
]);
export const factSource = pgEnum('fact_source', ['user', 'document', 'website', 'ai_suggested']);
export const factStatus = pgEnum('fact_status', ['unverified', 'verified', 'rejected']);

export const businessFacts = pgTable(
  'business_facts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    category: factCategory('category').notNull(),
    label: text('label').notNull(),
    value: text('value').notNull(),
    source: factSource('source').notNull(),
    sourceDetail: text('source_detail'),
    status: factStatus('status').notNull().default('unverified'),
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [uniqueIndex('business_facts_site_key_uq').on(t.siteId, t.key)],
);
export type BusinessFact = typeof businessFacts.$inferSelect;

// ---------------------------------------------------------------------------
// 素材（M02）。出典・利用条件・版を持つ。
// ---------------------------------------------------------------------------
export const assetKind = pgEnum('asset_kind', ['image', 'model', 'video', 'document', 'font']);
export const assetRights = pgEnum('asset_rights', ['owned', 'licensed', 'generic', 'unknown']);

export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id').references(() => sites.id, { onDelete: 'set null' }),
    kind: assetKind('kind').notNull(),
    name: text('name').notNull(),
    currentVersion: integer('current_version').notNull().default(1),
    /** owned=自社所有, licensed=許諾済み, generic=汎用素材（公開時にイメージ表示）, unknown=未確認 */
    rights: assetRights('rights').notNull().default('unknown'),
    source: text('source'),
    credit: text('credit'),
    usageTerms: text('usage_terms'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('assets_org_idx').on(t.orgId, t.createdAt)],
);
export type Asset = typeof assets.$inferSelect;

export interface AssetVersionDetails {
  model?: { meshes: number; triangles: number; animations: string[]; extensionsUsed: string[] };
}

export const assetVersions = pgTable(
  'asset_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    storageKey: text('storage_key').notNull(),
    contentType: text('content_type').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    sha256: text('sha256').notNull(),
    originalFilename: text('original_filename').notNull(),
    width: integer('width'),
    height: integer('height'),
    /** 形式別の詳細（GLB: メッシュ数・三角形数・アニメーション名・拡張機能） */
    details: jsonb('details').$type<AssetVersionDetails>(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('asset_versions_asset_version_uq').on(t.assetId, t.version)],
);
export type AssetVersion = typeof assetVersions.$inferSelect;

// ---------------------------------------------------------------------------
// 監査履歴・送信メール（M02）
// ---------------------------------------------------------------------------
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_events_org_idx').on(t.orgId, t.createdAt)],
);

export const emailStatus = pgEnum('email_status', ['pending', 'sent', 'failed']);

export const emailOutbox = pgTable('email_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  toAddress: text('to_address').notNull(),
  subject: text('subject').notNull(),
  bodyText: text('body_text').notNull(),
  kind: text('kind').notNull(),
  status: emailStatus('status').notNull().default('pending'),
  /** 開発・試験の模擬送信（log ドライバー）で「送信済み」になったもの */
  simulated: boolean('simulated').notNull().default(false),
  error: text('error'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// AI生成・編集の実行記録（M04）。入力版・モデル・プロンプト・演出カタログの版・利用量・結果を残す。
// ---------------------------------------------------------------------------
export const aiRunKind = pgEnum('ai_run_kind', ['draft', 'edit']);
export const aiRunStatus = pgEnum('ai_run_status', [
  'queued',
  'running',
  /** 推論が確認の質問を返した（回答して再依頼できる） */
  'needs_input',
  /** 規則により実行しなかった（未確認の価格の掲載など）。理由を summary に持つ */
  'refused',
  'succeeded',
  'failed',
  'cancelled',
]);
export type AiRunStatus = (typeof aiRunStatus.enumValues)[number];

export interface AiRunError {
  code: string;
  message: string;
  retryable: boolean;
  details?: unknown;
}
export interface AiRunChange {
  scope: string;
  label: string;
}

export const aiRuns = pgTable(
  'ai_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    kind: aiRunKind('kind').notNull(),
    status: aiRunStatus('status').notNull().default('queued'),
    instruction: text('instruction').notNull(),
    /** 利用者が選んだ編集対象（ScopeRef）。null は指定なし */
    scope: text('scope').array(),
    /** 依頼の再送を1件にまとめるキー（画面が送信ごとに発行する） */
    requestId: text('request_id').notNull(),
    /** 確認質問への回答・再試行の元になった実行 */
    parentRunId: uuid('parent_run_id'),
    /** 依頼時に利用者が見ていた版 */
    requestedRevisionId: uuid('requested_revision_id').notNull(),
    /** 推論に渡した版（実行開始時の下書き） */
    inputRevisionId: uuid('input_revision_id'),
    /** 保存された版（変更がなかった・失敗した場合は null） */
    resultRevisionId: uuid('result_revision_id'),
    jobId: uuid('job_id'),
    questions: jsonb('questions').$type<string[]>(),
    summary: text('summary'),
    changes: jsonb('changes').$type<AiRunChange[]>(),
    notes: jsonb('notes').$type<string[]>(),
    error: jsonb('error').$type<AiRunError>(),
    driver: text('driver'),
    model: text('model'),
    modelRevision: text('model_revision'),
    /** 模擬推論での結果（実績・評価として扱わない） */
    simulated: boolean('simulated').notNull().default(false),
    promptVersion: text('prompt_version'),
    catalogVersion: text('catalog_version'),
    attempts: integer('attempts').notNull().default(0),
    calls: integer('calls').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    /** 推論の原価（マイクロ円 = 円の100万分の1）。再試行で消費した分も含める */
    costMicroYen: bigint('cost_micro_yen', { mode: 'number' }).notNull().default(0),
    /** 推論の待ち時間の合計（ミリ秒） */
    latencyMs: integer('latency_ms').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('ai_runs_site_request_uq').on(t.siteId, t.requestId),
    index('ai_runs_site_idx').on(t.siteId, t.createdAt),
    index('ai_runs_org_month_idx').on(t.orgId, t.createdAt),
  ],
);
export type AiRun = typeof aiRuns.$inferSelect;
