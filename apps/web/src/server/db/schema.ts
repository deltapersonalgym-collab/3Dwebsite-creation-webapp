import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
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
import type { UiLocale } from '../../i18n/locales';
import { STILL_KINDS, type StillKind } from '../../site-renderer/scene/stills';
import {
  BILLING_INTERVALS,
  PAID_PLAN_KEYS,
  PLAN_KEYS,
  type BillingInterval,
  type LimitOverrides,
  type PaidPlanKey,
  type PlanKey,
} from '../billing/plans';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/** Literals for a CHECK constraint (`'free', 'personal'`). For constants of this code base only, never for input */
const sqlList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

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
    // Only the jobs that can still be claimed, in the order in which they are claimed
    index('jobs_claim_idx')
      .on(t.priority, t.runAt)
      .where(sql`${t.status} in ('queued', 'running')`),
    index('jobs_org_idx').on(t.orgId, t.createdAt),
  ],
);

export type Job = typeof jobs.$inferSelect;

// ---------------------------------------------------------------------------
// アカウント（M02）
// ---------------------------------------------------------------------------
/** プラットフォームの運営者（拡張の審査・停止など、組織をまたぐ操作）。付与は運用の CLI だけで行う */
export const platformRole = pgEnum('platform_role', ['operator']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** 小文字に正規化して保存する */
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  /** The operator has stopped the account: it cannot log in until the operator lets it in again */
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
  disabledReason: text('disabled_reason'),
  platformRole: platformRole('platform_role'),
  /** 管理画面とメールの言語（ja / en / ko）。登録した画面の言語が入る。null は以前の未選択（画面はブラウザの言語、メールは ja） */
  uiLocale: text('ui_locale'),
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
    /** When this login passed the second factor. Without it, a login of a user with two-factor login does not count */
    secondFactorAt: timestamp('second_factor_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/** Two-factor login: the authenticator key of a user. It counts only once a code has confirmed it */
export const userTwoFactor = pgTable('user_two_factor', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** Encrypted with sealOwned() */
  secretEnc: text('secret_enc').notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  /** The 30-second step of the last accepted code. A code counts only for a later step, so it works once */
  lastUsedStep: integer('last_used_step'),
  ...timestamps,
});

/** The recovery codes that are left. Only hashes; using a code deletes its row */
export const twoFactorRecoveryCodes = pgTable(
  'two_factor_recovery_codes',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.codeHash] })],
);

/** The password was right, the second factor is still missing. This is not a login: it opens nothing */
export const loginChallenges = pgTable(
  'login_challenges',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('login_challenges_user_idx').on(t.userId)],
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

/**
 * 環境全体の状態（M10）。`encryption_key_check` は DATA_ENCRYPTION_KEY で暗号化した決まった文字列で、
 * 稼働確認で復号できるか確かめる（別の鍵で復元・起動したことを検出する）。
 */
export const platformState = pgTable('platform_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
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
  /** 公開に承認を必須にする（M09）。承認された版だけを公開できる */
  requirePublishApproval: boolean('require_publish_approval').notNull().default(false),
  /** From this time on, members need two-factor login to open the organization. null: not required */
  requireTwoFactorFrom: timestamp('require_two_factor_from', { withTimezone: true }),
  /** 組織の削除の申請（M09）。予定の時刻まで公開を止めて閲覧のみにし、その後に削除する */
  deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true }),
  deletionScheduledFor: timestamp('deletion_scheduled_for', { withTimezone: true }),
  deletionRequestedBy: uuid('deletion_requested_by'),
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
/** 事業情報の変更の自動反映。autoKeys の事実だけ、確認済みになったら承認なしで公開する */
export interface FactSyncSettings {
  autoKeys: string[];
  /** 自動公開を設定した利用者（自動公開はこの利用者の権限で行う） */
  updatedBy?: string;
  updatedAt?: string;
}

/**
 * 公開サイトの閲覧の集計（M06）。Cookie・訪問者の識別子は使わない。
 * off：計測しない／consent_required：訪問者の同意後だけ／anonymous：同意なしで匿名の集計だけ。
 * どの方式でも、ブラウザーの Global Privacy Control・Do Not Track があれば送らない。
 */
export type AnalyticsMode = 'off' | 'consent_required' | 'anonymous';
export interface AnalyticsSettings {
  mode: AnalyticsMode;
  /** 計測を始めた日時（これより前は「計測していない」期間として表示する） */
  since?: string;
  updatedBy?: string;
  updatedAt?: string;
}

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
    /** 公開用のサブドメイン（<subdomain>.<SITES_BASE_DOMAIN>）。全組織で一意 */
    subdomain: text('subdomain').notNull(),
    /** 配信中の公開版（M05）。ビルド完了後にだけ切り替える。null は未公開 */
    publishedPublicationId: uuid('published_publication_id'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    /** 公開版の通し番号の最大値（サイトの行ロック下で採番する） */
    publicationCount: integer('publication_count').notNull().default(0),
    /** 事業情報の変更を公開ページへ反映する範囲（M06）。既定は差分承認（自動公開なし） */
    factSyncSettings: jsonb('fact_sync_settings')
      .$type<FactSyncSettings>()
      .notNull()
      .default({ autoKeys: [] }),
    /** 閲覧の集計（M06）。既定は計測しない */
    analyticsSettings: jsonb('analytics_settings')
      .$type<AnalyticsSettings>()
      .notNull()
      .default({ mode: 'off' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    /**
     * The operator has stopped the site: no public pages, no share links and no publishing until the operator lifts it.
     * The customer sees the reason and can go on editing.
     */
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    suspendedReason: text('suspended_reason'),
    /** The request that made the site. The same request sent again gets the site that is there */
    requestId: text('request_id'),
    /** ブランド（色・書体・ロゴ・アイコン）の固定（M09）。固定中は手動・AI・復元のどれでも変更しない */
    brandLockedAt: timestamp('brand_locked_at', { withTimezone: true }),
    brandLockedBy: uuid('brand_locked_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('sites_org_slug_uq').on(t.orgId, t.slug),
    uniqueIndex('sites_subdomain_uq').on(t.subdomain),
    uniqueIndex('sites_org_request_uq').on(t.orgId, t.requestId),
  ],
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
  /** 確認済みの事業情報の変更を本文へ反映した版（M06） */
  'fact_sync',
  /** 成果画面の改善案を適用した版（M06） */
  'insight',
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
export const factSource = pgEnum('fact_source', [
  'user',
  'document',
  'website',
  'ai_suggested',
  /** 拡張が API で登録した（M07） */
  'extension',
]);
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
    /** The file is gone and no longer counts as used storage. The row stays, because approvals look at it */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('asset_versions_asset_version_uq').on(t.assetId, t.version),
    // With the size, the storage used by an organization is added up from the index alone
    index('asset_versions_kept_idx')
      .on(t.orgId, t.size)
      .where(sql`${t.deletedAt} is null`),
  ],
);
export type AssetVersion = typeof assetVersions.$inferSelect;

/**
 * Pictures of 3D scenes, drawn in the browser of a member (services/stills.ts). Everything can be made again, so rows
 * may go at any time. A published site keeps copies of its own.
 */
export const sceneStills = pgTable(
  'scene_stills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    /** ID of the scene inside the document. A language that changes the 3D has pictures of its own: `<id>:<language>` */
    sceneId: text('scene_id').notNull(),
    kind: text('kind').$type<StillKind>().notNull(),
    /** SHA-256 of everything the picture depends on (stillSource) */
    hash: text('hash').notNull(),
    storageKey: text('storage_key').notNull(),
    sha256: text('sha256').notNull(),
    size: integer('size').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    /** Drawn by someone who may publish. Only these go into a published site */
    trusted: boolean('trusted').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('scene_stills_site_uq').on(t.siteId, t.hash, t.kind),
    index('scene_stills_scene_idx').on(t.siteId, t.sceneId, t.createdAt),
    index('scene_stills_org_idx').on(t.orgId),
    check('scene_stills_kind_ck', sql`${t.kind} in (${sqlList(STILL_KINDS)})`),
  ],
);
export type SceneStill = typeof sceneStills.$inferSelect;

// ---------------------------------------------------------------------------
// 監査履歴・送信メール（M02）
// ---------------------------------------------------------------------------
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** 記録した時点の担当者の名前とメールアドレス（M09。退会・改名の後も履歴で照合できるように残す） */
    actorName: text('actor_name'),
    actorEmail: text('actor_email'),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_events_org_idx').on(t.orgId, t.createdAt),
    index('audit_events_org_actor_idx').on(t.orgId, t.actorUserId, t.createdAt),
    index('audit_events_target_idx').on(t.targetId),
  ],
);

export const emailStatus = pgEnum('email_status', ['pending', 'sent', 'failed']);

export const emailOutbox = pgTable('email_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  toAddress: text('to_address').notNull(),
  /** Who gets the answer: for a form message the visitor who wrote it */
  replyTo: text('reply_to'),
  subject: text('subject').notNull(),
  bodyText: text('body_text').notNull(),
  kind: text('kind').notNull(),
  status: emailStatus('status').notNull().default('pending'),
  /** 開発・試験の模擬送信（log ドライバー）で「送信済み」になったもの */
  simulated: boolean('simulated').notNull().default(false),
  /** What the mail system said. It may name our own servers, so it is not shown to customers */
  error: text('error'),
  /** The mail server does not take mail for this address */
  refused: boolean('refused').notNull().default(false),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// AI生成・編集の実行記録（M04）。入力版・モデル・プロンプト・演出カタログの版・利用量・結果を残す。
// ---------------------------------------------------------------------------
export const aiRunKind = pgEnum('ai_run_kind', ['draft', 'edit', 'translate']);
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
/** Steps of a draft: the look is chosen, the pages are written, the site is put together and checked. */
export interface AiRunProgress {
  step: 'look' | 'write' | 'build';
  siteName?: string;
  pages?: { title: string; done: boolean }[];
  /** The site as far as it is (SiteDocument). It is shown, never saved as a version */
  document?: unknown;
}
export interface AiRunChange {
  scope: string;
  label: string;
}

/** 部品単位の AI 編集の提案（ai_runs.proposal） */
export interface AiProposal {
  ops: unknown[];
  targets: string[];
  details: { target: string; label: string; before: string; after: string }[];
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
    /** How far a draft is, for the person who waits for it. Empty once the run has ended */
    progress: jsonb('progress').$type<AiRunProgress>(),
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
    /**
     * apply：検証済みの結果をそのまま版として保存する（従来）。
     * propose：部品単位の依頼。結果を保存せず提案として持ち、利用者が変更前後を見て適用・破棄する。
     */
    mode: text('mode').$type<'apply' | 'propose'>().notNull().default('apply'),
    /** 部品の中で変えてよい項目（例 props.heading・motion）。null は部品の中すべて */
    allowedPaths: jsonb('allowed_paths').$type<string[]>(),
    /** 提案（propose のとき）：編集操作・変わる対象・変更前後 */
    proposal: jsonb('proposal').$type<AiProposal>(),
    /** 提案への判断：applied（適用して版を保存）／discarded（破棄）／stale（後の手動の変更と重なり適用せず） */
    decision: text('decision').$type<'applied' | 'discarded' | 'stale'>(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    /** 説明・確認の質問を書く言語（依頼した人の管理画面の言語）。ja / en / ko */
    responseLocale: text('response_locale'),
    /** 編集するサイトの言語（翻訳版を編集するときはその言語）。ja / en / ko */
    contentLocale: text('content_locale'),
    /**
     * 原価をどの枠から引くか（D-13）。org：組織の枠（有料の契約のチーム・契約を管理しない配備）。
     * personal：依頼した人の無料の枠（有料の契約のない組織。全組織で1人1つ）。組織の上限・全体の上限はどちらにも掛かる
     */
    charge: text('charge').$type<'org' | 'personal'>().notNull().default('org'),
    /**
     * 無料の枠から受付の時に確保した額（マイクロ円。D-13、再監査の指摘 3）。1回の依頼（再試行を含む）が使える
     * 上限で、推論の前に確かめる。待機中・実行中の間だけ枠から引き、終わったら実際の原価だけを数える（残りは戻る）
     */
    reservedMicroYen: bigint('reserved_micro_yen', { mode: 'number' }).notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('ai_runs_site_request_uq').on(t.siteId, t.requestId),
    index('ai_runs_site_idx').on(t.siteId, t.createdAt),
    index('ai_runs_org_month_idx').on(t.orgId, t.createdAt),
    index('ai_runs_personal_month_idx')
      .on(t.createdBy, t.createdAt)
      .where(sql`${t.charge} = 'personal'`),
  ],
);
export type AiRun = typeof aiRuns.$inferSelect;

/**
 * 推論1回ごとの原価の記録（D-13、再監査の指摘 4）。推論の前に最悪の原価を押さえ（pending）、推論の後に
 * 推論サービスの確かな利用量で精算する（settled）。利用量が報告されない・不正・時間切れなどで確かめられなければ、
 * 押さえた額のまま残す（unconfirmed）。ワーカーが推論の途中で止まった場合も pending のまま残り、押さえた額で数える。
 * 実行の原価・無料の枠・組織の上限は、この記録から数える（再試行・ワーカーの中断で二重に数えず、少なくも数えない）
 */
export const aiRunCalls = pgTable(
  'ai_run_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    runId: uuid('run_id')
      .notNull()
      .references(() => aiRuns.id, { onDelete: 'cascade' }),
    /** ジョブの試行の番号と、試行の中の推論の番号 */
    attempt: integer('attempt').notNull(),
    seq: integer('seq').notNull(),
    status: text('status')
      .$type<'pending' | 'settled' | 'unconfirmed'>()
      .notNull()
      .default('pending'),
    /** 推論の前に押さえた最悪の原価（マイクロ円） */
    holdMicroYen: bigint('hold_micro_yen', { mode: 'number' }).notNull(),
    /** 確かな利用量による原価（settled のとき） */
    costMicroYen: bigint('cost_micro_yen', { mode: 'number' }),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    /** 推論サービスが付けた要求の ID（照合に使う。記録の ID は要求の見出しで送る：AI_CLIENT_REQUEST_ID_HEADER） */
    providerRequestId: text('provider_request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    /** 推論サービスの利用の記録との照合で精算した時刻（P1-D13-5） */
    reconciledAt: timestamp('reconciled_at', { withTimezone: true }),
    /**
     * 推論の時の単価（100万トークンあたりの円。P1-A-002）。押さえと同じ単価を残し、後から届いた利用量はこの単価で
     * 精算する。null はこの列より前の推論（単価が分からない：照合では精算しない）。0 は明示の 0 円
     */
    priceInputYenPerMTok: doublePrecision('price_input_yen_per_mtok'),
    priceOutputYenPerMTok: doublePrecision('price_output_yen_per_mtok'),
  },
  (t) => [
    uniqueIndex('ai_run_calls_attempt_uq').on(t.runId, t.attempt, t.seq),
    index('ai_run_calls_run_idx').on(t.runId),
    index('ai_run_calls_provider_request_idx').on(t.providerRequestId),
  ],
);
export type AiRunCall = typeof aiRunCalls.$inferSelect;

// ---------------------------------------------------------------------------
// 公開（M05）。検査済みの不変スナップショット（公開版）と、配信先の参照（sites.published_publication_id）を分ける。
// ---------------------------------------------------------------------------
export const publicationKind = pgEnum('publication_kind', ['publish', 'restore']);
export const publicationStatus = pgEnum('publication_status', [
  'queued',
  'building',
  'succeeded',
  'failed',
  'cancelled',
]);
export type PublicationStatus = (typeof publicationStatus.enumValues)[number];

/** 公開前検査の結果。error があるとビルドしない */
export interface PublishCheck {
  level: 'error' | 'warning';
  code: string;
  message: string;
  pageId?: string;
  sectionId?: string;
  /** 対象（例 translation:ko、translation:ko#section:sec_1.props.heading）。多言語の検査で使う */
  target?: string;
  /** What the message names, for the screens that say it in another language */
  data?: Record<string, string | number>;
}

export interface PublicationFile {
  /** ストレージのキー（内容のハッシュを含み、上書きしない） */
  key: string;
  contentType: string;
  size: number;
  etag: string;
}

/** 公開版の中身。配信はこの一覧にあるファイルだけを返す */
export interface PublicationManifest {
  version: 1;
  /** ページのURL（先頭の / なし。トップは ''） → HTML */
  pages: Record<
    string,
    PublicationFile & {
      pageId: string;
      title: string;
      /** 検索に載せない（サイトマップに含めない）。M06 以前の公開版にはない */
      noindex?: boolean;
      /** 内容が最後に変わった公開日時（ISO）。サイトマップの lastmod */
      lastmod?: string;
      /** ページの言語（多言語の公開版だけ。既定の言語のページは接頭辞なしの URL） */
      lang?: 'ja' | 'en' | 'ko';
      /** 既定の言語での URL（拡張のブロック・転送の照合に使う） */
      baseSlug?: string;
      /** 同じページの各言語版の URL（言語 → 先頭の / なしの URL）。公開する言語だけ */
      alternates?: Record<string, string>;
    }
  >;
  notFound: PublicationFile;
  /** The same in the additional languages, by language. Publications from before 2026-12-23 have only the one above */
  notFoundIn?: Partial<Record<'ja' | 'en' | 'ko', PublicationFile>>;
  /**
   * 旧URL（先頭の / なし） → 転送先。既定の言語は「ページID」、追加の言語は「言語:ページID」（M06・P0）
   * redirectsVersion が 2 未満（記録なし）の公開版の言語なしの値は、以前の書き手のもの（seo.ts の parseRedirect）
   */
  redirects?: Record<string, string>;
  /** 転送表の書き方の版（2：値の言語が確定している）。以前の公開版にはない */
  redirectsVersion?: number;
  /** フォーム（セクションID → 項目の定義）。送信の検証はこの公開版の定義で行う（M06） */
  forms?: Record<string, PublishedForm>;
  /**
   * 拡張のブロック（セクションID → 置いた拡張とブロック・設定）。配信のときに導入の状態を見て枠を差し込む（M07）
   */
  extensionBlocks?: Record<string, PublishedExtensionBlock>;
  /** /_m/ 以下の配信パス → 素材・実行ファイル */
  files: Record<string, PublicationFile>;
  /** Which of these files is the icon of the site, for browsers that ask for /favicon.ico */
  icon?: string;
  revisionNumber: number;
  builtAt: string;
  rendererVersion: string;
}

export interface PublishedExtensionBlock {
  pageSlug: string;
  /** 拡張の id（manifest の id） */
  extensionId: string;
  blockId: string;
  settings: Record<string, string | number | boolean>;
}

export interface PublishedForm {
  pageSlug: string;
  heading: string;
  purpose: 'inquiry' | 'document_request' | 'reservation';
  successMessage: string;
  fields: {
    name: string;
    label: string;
    type: 'text' | 'email' | 'tel' | 'textarea' | 'select' | 'checkbox';
    required: boolean;
    options?: string[];
  }[];
  /** 追加の言語の版（訳の見出し・送信後の文・項目名・選択肢・ページの URL）。多言語（v3）の公開版だけ */
  langs?: Partial<
    Record<
      'ja' | 'en' | 'ko',
      {
        pageSlug: string;
        heading: string;
        successMessage: string;
        fields: Record<string, { label: string; options?: string[] }>;
      }
    >
  >;
  /** Default language of the site. Versions published before this was always recorded lack it, unless they have more
   *  than one language */
  lang?: 'ja' | 'en' | 'ko';
}

export interface PublicationError {
  code: string;
  message: string;
  retryable: boolean;
  details?: unknown;
}

export const sitePublications = pgTable(
  'site_publications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    /** サイト内の通し番号（公開 #N） */
    number: integer('number').notNull(),
    kind: publicationKind('kind').notNull(),
    status: publicationStatus('status').notNull().default('queued'),
    /** 元にした下書きの版 */
    revisionId: uuid('revision_id').notNull(),
    revisionNumber: integer('revision_number').notNull(),
    /** 復元の場合、中身を引き継いだ公開版 */
    sourcePublicationId: uuid('source_publication_id'),
    /** 公開操作の再送・連打を1件にまとめるキー（画面が操作ごとに発行する） */
    requestId: text('request_id').notNull(),
    jobId: uuid('job_id'),
    checks: jsonb('checks').$type<PublishCheck[]>(),
    manifest: jsonb('manifest').$type<PublicationManifest>(),
    error: jsonb('error').$type<PublicationError>(),
    attempts: integer('attempts').notNull().default(0),
    pageCount: integer('page_count'),
    byteSize: bigint('byte_size', { mode: 'number' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    /** 公開の根拠にした承認（M09。承認が必須の組織の公開で記録する） */
    reviewId: uuid('review_id'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('site_publications_site_request_uq').on(t.siteId, t.requestId),
    uniqueIndex('site_publications_site_number_uq').on(t.siteId, t.number),
    index('site_publications_site_idx').on(t.siteId, t.createdAt),
  ],
);
export type SitePublication = typeof sitePublications.$inferSelect;

export const domainStatus = pgEnum('domain_status', [
  /** 所有確認（DNS の TXT レコード）待ち */
  'pending',
  /** 所有確認済み。証明書の発行・HTTPS の確認待ち（http では配信する） */
  'verified',
  /** 証明書が発行され、HTTPS で表示できることを確認済み */
  'active',
  /** 削除、または別の組織が所有を確認したため手放した */
  'released',
]);
export type DomainStatus = (typeof domainStatus.enumValues)[number];
export const certStatus = pgEnum('cert_status', ['none', 'pending', 'issued', 'failed']);

export interface DomainProblem {
  code: string;
  message: string;
}

export const siteDomains = pgTable(
  'site_domains',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    /** 小文字・末尾のドットなし・ASCII（国際化ドメインは punycode） */
    hostname: text('hostname').notNull(),
    status: domainStatus('status').notNull().default('pending'),
    /** _voxigon-verify.<hostname> の TXT に設定してもらう値。同じ組織・同じホスト名では使い回す */
    verificationToken: text('verification_token').notNull(),
    /** 公開ページの正規のホスト名（ほかのホスト名からはここへ転送する） */
    isPrimary: boolean('is_primary').notNull().default(false),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    lastError: jsonb('last_error').$type<DomainProblem>(),
    certStatus: certStatus('cert_status').notNull().default('none'),
    certDriver: text('cert_driver'),
    /** 模擬の証明書（開発・試験）。実際の HTTPS ではない */
    certSimulated: boolean('cert_simulated').notNull().default(false),
    certCheckedAt: timestamp('cert_checked_at', { withTimezone: true }),
    certIssuedAt: timestamp('cert_issued_at', { withTimezone: true }),
    certDetail: jsonb('cert_detail').$type<Record<string, unknown>>(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    releasedReason: text('released_reason'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    // 配信に使うホスト名は全組織で1件だけ
    uniqueIndex('site_domains_live_host_uq')
      .on(t.hostname)
      .where(sql`${t.status} in ('verified', 'active')`),
    uniqueIndex('site_domains_site_host_uq')
      .on(t.siteId, t.hostname)
      .where(sql`${t.status} <> 'released'`),
    index('site_domains_host_idx').on(t.hostname),
    index('site_domains_site_idx').on(t.siteId),
  ],
);
export type SiteDomain = typeof siteDomains.$inferSelect;

/**
 * 下書きの限定共有（M05）。リンクを知っているだけでは見られず、許可したメールアドレスで
 * 確認コードを受け取った人（または組織のメンバー）だけが閲覧できる。
 */
export const previewShares = pgTable(
  'preview_shares',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    /** 共有する版。null は「最新の下書き」（共有後の編集も見える） */
    revisionId: uuid('revision_id'),
    label: text('label').notNull(),
    /** 閲覧を許可するメールアドレス（小文字） */
    allowedEmails: text('allowed_emails').array().notNull(),
    /** リンクの識別子（推測できない乱数。閲覧には別途メールの確認が必要） */
    token: text('token').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastViewedAt: timestamp('last_viewed_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('preview_shares_token_uq').on(t.token),
    index('preview_shares_site_idx').on(t.siteId, t.createdAt),
  ],
);
export type PreviewShare = typeof previewShares.$inferSelect;

export const previewShareCodes = pgTable(
  'preview_share_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shareId: uuid('share_id')
      .notNull()
      .references(() => previewShares.id, { onDelete: 'cascade' }),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('preview_share_codes_share_idx').on(t.shareId, t.email, t.createdAt)],
);

// ---------------------------------------------------------------------------
// 事業情報の変更の同期（M06）。確認済みの事実と本文の差から作る変更案。
// ---------------------------------------------------------------------------
export const factSyncStatus = pgEnum('fact_sync_status', [
  /** 承認待ち */
  'pending',
  /** 下書きに反映済み（公開はまだ） */
  'applied',
  /** 反映して公開を依頼した */
  'published',
  /** 見送った */
  'dismissed',
  /** 新しい変更案に置き換わった */
  'superseded',
  /** 反映後に取り消した */
  'reverted',
  /** 自動反映できなかった（理由は error） */
  'failed',
]);
export type FactSyncStatus = (typeof factSyncStatus.enumValues)[number];

/** 変更案の1行（仕様の表の値を事業情報の値に合わせる） */
export interface FactSyncChange {
  factKey: string;
  factLabel: string;
  pageId: string;
  pageTitle: string;
  sectionId: string;
  rowId: string;
  label: string;
  from: string;
  to: string;
}

/** 自由な文章で事業情報を参照している箇所（自動では書き換えず、確認を促す） */
export interface FactSyncReview {
  factKey: string;
  factLabel: string;
  pageId: string;
  pageTitle: string;
  sectionId: string;
}

export const factSyncs = pgTable(
  'fact_syncs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    status: factSyncStatus('status').notNull().default('pending'),
    /** 自動反映の対象（設定で許可された事実だけの変更）だったか */
    auto: boolean('auto').notNull().default(false),
    factKeys: text('fact_keys').array().notNull(),
    /** 変更案を作った下書きの版 */
    baseRevisionId: uuid('base_revision_id').notNull(),
    ops: jsonb('ops').$type<EditOp[]>().notNull(),
    changes: jsonb('changes').$type<FactSyncChange[]>().notNull(),
    reviews: jsonb('reviews').$type<FactSyncReview[]>().notNull().default([]),
    appliedRevisionId: uuid('applied_revision_id'),
    publicationId: uuid('publication_id'),
    /** 反映前に配信していた公開版（取り消し時に戻す先） */
    previousPublicationId: uuid('previous_publication_id'),
    error: jsonb('error').$type<{ code: string; message: string }>(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('fact_syncs_site_idx').on(t.siteId, t.createdAt)],
);
export type FactSync = typeof factSyncs.$inferSelect;

// ---------------------------------------------------------------------------
// 問い合わせ・資料請求（M06）。公開ページのフォームの受信と、通知・CRM・資料送付の配送。
// ---------------------------------------------------------------------------
/** フォームの資料請求で送る資料（フォームのセクションID → 素材の版） */
export type FormDocuments = Record<string, { assetId: string; version: number }>;

export const siteFormSettings = pgTable('site_form_settings', {
  siteId: uuid('site_id')
    .primaryKey()
    .references(() => sites.id, { onDelete: 'cascade' }),
  orgId: uuid('org_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  /** 受信を知らせるメールの宛先（事業者の担当者） */
  notifyEmails: text('notify_emails').array().notNull().default([]),
  /** CRM などへ送る Webhook の URL（https） */
  webhookUrl: text('webhook_url'),
  /** Webhook の署名用の鍵（暗号化して保存。画面には作成時に一度だけ表示） */
  webhookSecretEnc: text('webhook_secret_enc'),
  /** 一時停止中は送らずに保留し、再開時にまとめて送る */
  webhookPaused: boolean('webhook_paused').notNull().default(false),
  documents: jsonb('documents').$type<FormDocuments>().notNull().default({}),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps,
});
export type SiteFormSettings = typeof siteFormSettings.$inferSelect;

export const addressAnswer = pgEnum('address_answer', ['waiting', 'accepted', 'declined']);
/**
 * Addresses that a site wants to tell about form messages, and what their owners answered when asked (T-124).
 * Nothing is sent to an address before its owner agreed. Members with a confirmed address are not asked.
 */
export const notificationAddresses = pgTable(
  'notification_addresses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Lower case, as in users.email */
    email: text('email').notNull(),
    answer: addressAnswer('answer').notNull().default('waiting'),
    /** Language of the mails: of the person who asked, then of the page where the owner answered */
    locale: text('locale').notNull().default('ja'),
    askedBy: uuid('asked_by').references(() => users.id, { onDelete: 'set null' }),
    /** The last time the owner was asked by mail */
    askedAt: timestamp('asked_at', { withTimezone: true }),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex('notification_addresses_org_uq').on(t.orgId, t.email)],
);
export type NotificationAddress = typeof notificationAddresses.$inferSelect;

export interface SubmittedField {
  name: string;
  label: string;
  value: string;
}

export const formSubmissions = pgTable(
  'form_submissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    /** 送信を受けた公開版 */
    publicationId: uuid('publication_id'),
    sectionId: text('section_id').notNull(),
    pageSlug: text('page_slug').notNull(),
    formHeading: text('form_heading').notNull(),
    purpose: text('purpose').notNull(),
    fields: jsonb('fields').$type<SubmittedField[]>().notNull(),
    /** 申込者のメール（資料の送付先。メールの項目がなければ null） */
    requesterEmail: text('requester_email'),
    /** Language of the page that the form was on. Null: received before this was recorded */
    lang: text('lang').$type<'ja' | 'en' | 'ko'>(),
    /** 同じ内容の再送（二重送信・戻る→再送）をまとめるための値（サイト・フォーム・内容のハッシュ） */
    dedupeKey: text('dedupe_key').notNull(),
    /** 同じ内容の再送を受けた回数（登録は1件のまま） */
    duplicateCount: integer('duplicate_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('form_submissions_site_idx').on(t.siteId, t.createdAt),
    index('form_submissions_dedupe_idx').on(t.siteId, t.dedupeKey, t.createdAt),
  ],
);
export type FormSubmission = typeof formSubmissions.$inferSelect;

export const formChannel = pgEnum('form_channel', ['notify_email', 'webhook', 'document_email']);
export type FormChannel = (typeof formChannel.enumValues)[number];
export const formDeliveryStatus = pgEnum('form_delivery_status', [
  'pending',
  /** 送信済み（メールは送信の依頼まで。実際の送信は email_outbox） */
  'sent',
  'retrying',
  /** 再試行しても届かなかった（運営者が再送できる） */
  'failed',
  /** On hold: the connection to the CRM is paused, or the owner of the address has not agreed yet */
  'paused',
  /** 送る必要がなくなった（設定の削除など） */
  'skipped',
]);
export type FormDeliveryStatus = (typeof formDeliveryStatus.enumValues)[number];

export const formDeliveries = pgTable(
  'form_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    submissionId: uuid('submission_id')
      .notNull()
      .references(() => formSubmissions.id, { onDelete: 'cascade' }),
    channel: formChannel('channel').notNull(),
    /** 宛先（メールアドレス、Webhook はホスト名） */
    target: text('target').notNull(),
    status: formDeliveryStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    /** `detail` is what the other system answered */
    lastError: jsonb('last_error').$type<{
      code: string;
      message: string;
      httpStatus?: number;
      detail?: string;
    }>(),
    outboxId: uuid('outbox_id'),
    jobId: uuid('job_id'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('form_deliveries_target_uq').on(t.submissionId, t.channel, t.target),
    index('form_deliveries_site_idx').on(t.siteId, t.status),
  ],
);
export type FormDelivery = typeof formDeliveries.$inferSelect;

// ---------------------------------------------------------------------------
// 成果の計測（M06）。閲覧の集計は日・ページ・流入元・端末の件数だけを持ち、訪問者を識別しない。
// ---------------------------------------------------------------------------
export const siteAnalyticsDaily = pgTable(
  'site_analytics_daily',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    /** 日本時間の日付 */
    day: date('day').notNull(),
    path: text('path').notNull(),
    /** 流入元の分類（direct・search・social・ai・referral・campaign・internal） */
    source: text('source').notNull(),
    /** 参照元のホスト名（パス・検索語は持たない。直接・サイト内は空） */
    refHost: text('ref_host').notNull().default(''),
    device: text('device').notNull(),
    pageviews: integer('pageviews').notNull().default(0),
    /** サイトの外から来て最初に見たページの件数（流入） */
    entrances: integer('entrances').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.day, t.path, t.source, t.refHost, t.device] }),
    index('site_analytics_daily_org_idx').on(t.orgId),
  ],
);

export const searchConnectionStatus = pgEnum('search_connection_status', [
  /** 認可は済み、プロパティ（サイト）の選択待ち */
  'pending_property',
  'connected',
  /** 認可の取り消し・期限切れなど。接続し直しが必要 */
  'error',
]);

/** 検索データ（Google Search Console）との接続。更新用の鍵は暗号化して保存する */
export const siteSearchConnections = pgTable('site_search_connections', {
  siteId: uuid('site_id')
    .primaryKey()
    .references(() => sites.id, { onDelete: 'cascade' }),
  orgId: uuid('org_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  /** google（実接続）・simulated（開発・試験の模擬。実績として扱わない） */
  provider: text('provider').notNull(),
  status: searchConnectionStatus('status').notNull(),
  refreshTokenEnc: text('refresh_token_enc'),
  /** 選んだプロパティ（例 sc-domain:example.co.jp、https://www.example.co.jp/） */
  property: text('property'),
  lastError: jsonb('last_error').$type<{ code: string; message: string }>(),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  /** 取り込んだデータの期間 */
  dataFrom: date('data_from'),
  dataTo: date('data_to'),
  connectedBy: uuid('connected_by').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps,
});
export type SiteSearchConnection = typeof siteSearchConnections.$inferSelect;

/** 検索データの日別の集計（ページ別・検索語別） */
export const siteSearchDaily = pgTable(
  'site_search_daily',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    /** page（URL のパス）・query（検索語） */
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    clicks: integer('clicks').notNull().default(0),
    impressions: integer('impressions').notNull().default(0),
    /** 平均掲載順位 × 表示回数（期間で合算して表示回数で割る） */
    positionSum: doublePrecision('position_sum').notNull().default(0),
    /** 模擬データ（開発・試験）。実績として表示しない */
    simulated: boolean('simulated').notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.day, t.kind, t.key] }),
    index('site_search_daily_org_idx').on(t.orgId),
  ],
);

// ---------------------------------------------------------------------------
// 拡張（M07）。外部の開発者が登録し、運営者が審査した版だけをカタログに出す。
// 組織（顧客）がサイトに導入し、許可した権限の範囲だけで API・イベント・公開ページのブロックを使う。
// ---------------------------------------------------------------------------
export const extensionStatus = pgEnum('extension_status', ['listed', 'delisted']);

export const extensions = pgTable(
  'extensions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** manifest の id（例 acme.business-calendar）。カタログ全体で一意 */
    slug: text('slug').notNull().unique(),
    /** 開発した組織。公式の拡張（プラットフォームが動かす）は null */
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** 公式の拡張の処理（ga4・hubspot_forms・slack_notify）。外部の拡張は null */
    builtin: text('builtin'),
    /** イベントの署名とアクセスの鍵の発行に使う秘密鍵（暗号化）。公式は null */
    secretEnc: text('secret_enc'),
    status: extensionStatus('status').notNull().default('listed'),
    /** 運営者がカタログから外した理由 */
    delistedReason: text('delisted_reason'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [index('extensions_org_idx').on(t.orgId)],
);
export type Extension = typeof extensions.$inferSelect;

export const extensionVersionStatus = pgEnum('extension_version_status', [
  /** 審査待ち */
  'submitted',
  'approved',
  'rejected',
  /** 運営者が停止した（導入済みのサイトでもブロック・イベント・API が止まる） */
  'suspended',
]);
export type ExtensionVersionStatus = (typeof extensionVersionStatus.enumValues)[number];

export const extensionVersions = pgTable(
  'extension_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    extensionId: uuid('extension_id')
      .notNull()
      .references(() => extensions.id, { onDelete: 'cascade' }),
    /** 開発した組織（RLS 用に extensions から写す）。公式は null */
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    version: text('version').notNull(),
    manifest: jsonb('manifest').$type<Record<string, unknown>>().notNull(),
    status: extensionVersionStatus('status').notNull().default('submitted'),
    reviewNote: text('review_note'),
    submittedBy: uuid('submitted_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    suspendedReason: text('suspended_reason'),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('extension_versions_uq').on(t.extensionId, t.version),
    index('extension_versions_status_idx').on(t.status, t.createdAt),
  ],
);
export type ExtensionVersion = typeof extensionVersions.$inferSelect;

export const installationStatus = pgEnum('extension_installation_status', ['active', 'disabled']);

export const extensionInstallations = pgTable(
  'extension_installations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 導入した組織（顧客） */
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    extensionId: uuid('extension_id')
      .notNull()
      .references(() => extensions.id, { onDelete: 'cascade' }),
    versionId: uuid('version_id')
      .notNull()
      .references(() => extensionVersions.id),
    /** 直前に使っていた版（「前の版に戻す」で使う） */
    previousVersionId: uuid('previous_version_id').references(() => extensionVersions.id, {
      onDelete: 'set null',
    }),
    status: installationStatus('status').notNull().default('active'),
    /** 利用者が同意した権限（導入・更新のときの版の manifest の権限） */
    permissions: text('permissions')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** 導入の設定（secret の項目を除く） */
    settings: jsonb('settings')
      .$type<Record<string, string | number | boolean>>()
      .notNull()
      .default({}),
    /** secret の項目（暗号化した JSON） */
    secretSettingsEnc: text('secret_settings_enc'),
    installedBy: uuid('installed_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('extension_installations_site_uq').on(t.siteId, t.extensionId),
    index('extension_installations_ext_idx').on(t.extensionId, t.versionId),
  ],
);
export type ExtensionInstallation = typeof extensionInstallations.$inferSelect;

export const extensionDeliveryStatus = pgEnum('extension_delivery_status', [
  'pending',
  'sent',
  'retrying',
  'failed',
  /** 送る必要がなくなった（無効化・停止された版・権限の取り消し・対象の削除） */
  'skipped',
]);
export type ExtensionDeliveryStatus = (typeof extensionDeliveryStatus.enumValues)[number];

/** 拡張へのイベントの配送。本文は送るときに作る（個人情報を保存しない） */
export const extensionDeliveries = pgTable(
  'extension_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    installationId: uuid('installation_id').references(() => extensionInstallations.id, {
      onDelete: 'set null',
    }),
    extensionId: uuid('extension_id')
      .notNull()
      .references(() => extensions.id, { onDelete: 'cascade' }),
    /** 送ろうとしたときの版 */
    versionId: uuid('version_id').references(() => extensionVersions.id, { onDelete: 'set null' }),
    /** イベントの id（Idempotency-Key と同じ。再送でも変わらない） */
    eventId: uuid('event_id').notNull().defaultRandom(),
    eventType: text('event_type').notNull(),
    /** イベントの対象（公開版の ID・受信の ID など） */
    subjectId: text('subject_id'),
    /** installation.* の内容（送る時点の状態ではなく、起きたときの状態） */
    data: jsonb('data').$type<Record<string, unknown>>(),
    status: extensionDeliveryStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastError: jsonb('last_error').$type<{
      code: string;
      message: string;
      httpStatus?: number;
      /** What the receiver wrote back */
      answer?: string;
    }>(),
    jobId: uuid('job_id'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('extension_deliveries_site_idx').on(t.siteId, t.createdAt),
    index('extension_deliveries_installation_idx').on(t.installationId, t.createdAt),
    index('extension_deliveries_ext_idx').on(t.extensionId, t.status, t.createdAt),
  ],
);
export type ExtensionDelivery = typeof extensionDeliveries.$inferSelect;

// ---------------------------------------------------------------------------
// 契約・請求（M08）。金額・請求の正は決済サービス。ここには反映した状態と、照合に使う写しを持つ。
// ---------------------------------------------------------------------------

/** 契約の出どころ。stripe: 決済サービスで申込、manual: 請求書払いなどで運営者が設定 */
export const billingSource = pgEnum('billing_source', ['stripe', 'manual']);

/** 組織の契約（1組織に1行。行がなければ Free プラン） */
export const billingAccounts = pgTable(
  'billing_accounts',
  {
    orgId: uuid('org_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    source: billingSource('source').notNull().default('stripe'),
    /** The plan in force. The database refuses any other key (T-97) */
    plan: text('plan').$type<PlanKey>().notNull().default('free'),
    /** Billing interval of the running subscription. null: Free or a manual contract */
    billingInterval: text('billing_interval').$type<BillingInterval>(),
    stripeCustomerId: text('stripe_customer_id'),
    stripeSubscriptionId: text('stripe_subscription_id'),
    stripePriceId: text('stripe_price_id'),
    /**
     * The card in force at Stripe (its ID, no card data). Compared with the two places where Stripe keeps a card, it
     * tells which of them the customer changed (T-106).
     */
    stripePaymentMethod: text('stripe_payment_method'),
    /** 決済サービスの契約の状態（active・past_due・canceled など、そのまま写す） */
    subscriptionStatus: text('subscription_status'),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    /** 支払いに失敗した最初の時刻（猶予の起点。支払われたら null） */
    pastDueSince: timestamp('past_due_since', { withTimezone: true }),
    /** 有料の契約が終わった時刻（公開の停止・保持期間の起点） */
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** この時刻を過ぎたらサイト・素材を削除する（契約の終了時に決まる。再開すれば null） */
    purgeAfter: timestamp('purge_after', { withTimezone: true }),
    purgedAt: timestamp('purged_at', { withTimezone: true }),
    /** 申込中の決済画面（同時に1つだけ。二重の申込を防ぐ） */
    checkoutSessionId: text('checkout_session_id'),
    checkoutPlan: text('checkout_plan').$type<PaidPlanKey>(),
    checkoutInterval: text('checkout_interval').$type<BillingInterval>(),
    checkoutExpiresAt: timestamp('checkout_expires_at', { withTimezone: true }),
    /**
     * A change that takes effect when the current period ends (a lower plan, or yearly → monthly). Stripe holds it in
     * a subscription schedule; these columns are our copy of it for the screen.
     */
    scheduledPlan: text('scheduled_plan').$type<PaidPlanKey>(),
    scheduledInterval: text('scheduled_interval').$type<BillingInterval>(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    stripeScheduleId: text('stripe_schedule_id'),
    /**
     * The owner chose to stay on Free when the paid contract ends. Without it the contract ends the usual way: public
     * sites stop, the admin screens become read-only and the data is deleted after the retention period.
     */
    freeAfterEnd: boolean('free_after_end').notNull().default(false),
    /** Audit log entries up to this time stay readable after a change to a plan without the audit log */
    auditLogUntil: timestamp('audit_log_until', { withTimezone: true }),
    /**
     * Limits agreed with an Enterprise customer, set by an operator. Missing keys keep the value of the plan.
     * The AI budget of an organization is `organizations.ai_monthly_budget_yen`.
     */
    limitOverrides: jsonb('limit_overrides').$type<LimitOverrides>(),
    /** 手動の契約のメモ（運営者が記入。請求書の番号など） */
    manualNote: text('manual_note'),
    /** 決済サービスから最後に状態を取り直した時刻 */
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    /** The operation that talks to Stripe for this organization now, and when its turn ends (billing/lease.ts) */
    leaseToken: uuid('lease_token'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('billing_accounts_customer_uq').on(t.stripeCustomerId),
    uniqueIndex('billing_accounts_subscription_uq').on(t.stripeSubscriptionId),
    index('billing_accounts_purge_idx').on(t.purgeAfter),
    check('billing_accounts_plan_ck', sql`${t.plan} in (${sqlList(PLAN_KEYS)})`),
    check(
      'billing_accounts_interval_ck',
      sql`${t.billingInterval} in (${sqlList(BILLING_INTERVALS)})`,
    ),
    check(
      'billing_accounts_checkout_ck',
      sql`${t.checkoutPlan} in (${sqlList(PAID_PLAN_KEYS)}) and ${t.checkoutInterval} in (${sqlList(BILLING_INTERVALS)})`,
    ),
    check(
      'billing_accounts_scheduled_ck',
      sql`${t.scheduledPlan} in (${sqlList(PAID_PLAN_KEYS)}) and ${t.scheduledInterval} in (${sqlList(BILLING_INTERVALS)})`,
    ),
  ],
);
export type BillingAccount = typeof billingAccounts.$inferSelect;

export const billingEventStatus = pgEnum('billing_event_status', [
  'received',
  'processed',
  /** 扱わない種類・対象の組織が見つからない */
  'ignored',
  'failed',
]);

/** 決済サービスからの通知（Webhook）。イベントID で重複を除き、再送の回数も残す */
export const billingEvents = pgTable(
  'billing_events',
  {
    /** 決済サービスのイベントID（evt_...） */
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    /** 処理時に特定した組織（不明なら null） */
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'set null' }),
    /** 対象（subscription・invoice・checkout session の ID） */
    objectId: text('object_id'),
    /** 対象の顧客（決済サービスの customer ID） */
    customerId: text('customer_id'),
    livemode: boolean('livemode').notNull().default(false),
    /** 決済サービスでイベントが起きた時刻 */
    eventCreatedAt: timestamp('event_created_at', { withTimezone: true }).notNull(),
    status: billingEventStatus('status').notNull().default('received'),
    /** 受け取った回数（2以上は重複して届いた） */
    deliveries: integer('deliveries').notNull().default(1),
    jobId: uuid('job_id'),
    error: jsonb('error').$type<{ code: string; message: string }>(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('billing_events_org_idx').on(t.orgId, t.createdAt),
    index('billing_events_status_idx').on(t.status, t.createdAt),
  ],
);
export type BillingEvent = typeof billingEvents.$inferSelect;

/** 請求書の写し（画面の表示と照合用。決済サービスの請求書ID で1件にまとめる） */
export const billingInvoices = pgTable(
  'billing_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    stripeInvoiceId: text('stripe_invoice_id').notNull(),
    stripeSubscriptionId: text('stripe_subscription_id'),
    number: text('number'),
    status: text('status'),
    currency: text('currency').notNull(),
    /** 金額は通貨の最小単位（円はそのまま円） */
    total: integer('total').notNull(),
    amountDue: integer('amount_due').notNull(),
    amountPaid: integer('amount_paid').notNull(),
    attemptCount: integer('attempt_count').notNull().default(0),
    billingReason: text('billing_reason'),
    periodStart: timestamp('period_start', { withTimezone: true }),
    periodEnd: timestamp('period_end', { withTimezone: true }),
    hostedInvoiceUrl: text('hosted_invoice_url'),
    invoicePdf: text('invoice_pdf'),
    /** 返金した金額（重複した申込の取り消し） */
    refundedAmount: integer('refunded_amount').notNull().default(0),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('billing_invoices_stripe_uq').on(t.stripeInvoiceId),
    index('billing_invoices_org_idx').on(t.orgId, t.issuedAt),
  ],
);
export type BillingInvoice = typeof billingInvoices.$inferSelect;

// ---------------------------------------------------------------------------
// 問い合わせ対応（M08）。顧客と運営者のやり取り。内容は組織のデータとして扱い、運営者は運営の画面からだけ読む。
// ---------------------------------------------------------------------------

export const supportCategory = pgEnum('support_category', [
  'billing',
  'technical',
  'account',
  'other',
]);
/** open: 運営者の返信待ち、answered: 顧客の返信待ち、closed: 解決 */
export const supportStatus = pgEnum('support_status', ['open', 'answered', 'closed']);

export const supportTickets = pgTable(
  'support_tickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    category: supportCategory('category').notNull(),
    subject: text('subject').notNull(),
    status: supportStatus('status').notNull().default('open'),
    /** 画面から同じ内容を再送しても1件にまとめるキー */
    requestId: text('request_id').notNull(),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('support_tickets_request_uq').on(t.orgId, t.requestId),
    index('support_tickets_org_idx').on(t.orgId, t.lastMessageAt),
    index('support_tickets_status_idx').on(t.status, t.lastMessageAt),
  ],
);
export type SupportTicket = typeof supportTickets.$inferSelect;

export const supportMessages = pgTable(
  'support_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => supportTickets.id, { onDelete: 'cascade' }),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** customer: 組織のメンバー、operator: 運営者 */
    authorKind: text('author_kind').$type<'customer' | 'operator'>().notNull(),
    body: text('body').notNull(),
    /** 同じ返信の再送を1件にまとめるキー */
    requestId: text('request_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('support_messages_request_uq').on(t.ticketId, t.requestId),
    index('support_messages_ticket_idx').on(t.ticketId, t.createdAt),
  ],
);
export type SupportMessage = typeof supportMessages.$inferSelect;

// ---------------------------------------------------------------------------
// Sales inquiries for Enterprise (T-104). The sender has no organization and often no account, so the table belongs to
// no tenant: only system-level code (withSystem) reads or writes it, and the row-level policy refuses everything else.
// ---------------------------------------------------------------------------

/** new: nobody has replied yet, contacted: an operator is in contact, closed: finished */
export const salesInquiryStatus = pgEnum('sales_inquiry_status', ['new', 'contacted', 'closed']);

export const salesInquiries = pgTable(
  'sales_inquiries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** One row per form submission, also when the browser sends it twice */
    requestId: text('request_id').notNull(),
    company: text('company').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    message: text('message').notNull(),
    /** Language of the form, so that the reply can use it */
    locale: text('locale').$type<UiLocale>().notNull(),
    status: salesInquiryStatus('status').notNull().default('new'),
    handledBy: uuid('handled_by').references(() => users.id, { onDelete: 'set null' }),
    /** The row is deleted after this time, whatever its status (personal data of people without an account) */
    purgeAfter: timestamp('purge_after', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('sales_inquiries_request_uq').on(t.requestId),
    index('sales_inquiries_status_idx').on(t.status, t.createdAt),
    index('sales_inquiries_purge_idx').on(t.purgeAfter),
  ],
);
export type SalesInquiry = typeof salesInquiries.$inferSelect;

// ---------------------------------------------------------------------------
// 企業運用（M09）：公開の承認・データの書き出し
// ---------------------------------------------------------------------------
export const reviewStatus = pgEnum('review_status', [
  /** 承認待ち */
  'pending',
  /** 承認済み（この版だけを公開できる） */
  'approved',
  /** 差し戻し（理由つき） */
  'rejected',
  /** 依頼した人・承認者が取り下げた */
  'withdrawn',
  /** 依頼・承認の後に下書きが変わったため無効 */
  'superseded',
]);
export type ReviewStatus = (typeof reviewStatus.enumValues)[number];

/** 公開の承認。下書きの特定の版に結び付け、版が変われば無効にする */
export const siteReviews = pgTable(
  'site_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    revisionId: uuid('revision_id')
      .notNull()
      .references(() => siteRevisions.id, { onDelete: 'cascade' }),
    revisionNumber: integer('revision_number').notNull(),
    status: reviewStatus('status').notNull().default('pending'),
    requestNote: text('request_note').notNull().default(''),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    requestedByName: text('requested_by_name').notNull(),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedByName: text('decided_by_name'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    /** この承認で最後に公開した公開版（復元では、承認で戻した公開版。1回だけ使える） */
    publicationId: uuid('publication_id'),
    /**
     * 承認の対象（D-14）。publish：下書きの版の公開。restore：過去の公開版へ戻す
     * （revision_id は戻す先の公開版の中身の版）
     */
    kind: text('kind').$type<'publish' | 'restore'>().notNull().default('publish'),
    /** 復元：戻す先の公開版 */
    targetPublicationId: uuid('target_publication_id'),
    targetPublicationNumber: integer('target_publication_number'),
    /**
     * 承認が結び付く配信中の公開版（D-14）。公開：承認の時に差分の基準にした配信中の公開版（未公開なら null）。
     * 復元：依頼の時に配信中だった公開版。承認の後に変わっていたら、その承認では公開・復元できない
     */
    livePublicationId: uuid('live_publication_id'),
    livePublicationNumber: integer('live_publication_number'),
    /**
     * live_publication_id を記録した承認か。false は基準を記録する前（移行 0018 の前）の承認で、公開には使えない
     * （公開に使い終えた承認は、その公開の根拠として残す）
     */
    baselineRecorded: boolean('baseline_recorded').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    // 1つのサイトで承認待ちは種類ごとに1件だけ（公開の承認と復元の承認は別に待てる）
    uniqueIndex('site_reviews_one_pending_uq')
      .on(t.siteId, t.kind)
      .where(sql`status = 'pending'`),
    index('site_reviews_site_idx').on(t.siteId, t.createdAt),
    // Deleting a site deletes its revisions, and each of them looks for its reviews
    index('site_reviews_revision_idx').on(t.revisionId),
    index('site_reviews_org_status_idx').on(t.orgId, t.status),
  ],
);
export type SiteReview = typeof siteReviews.$inferSelect;

export const exportStatus = pgEnum('export_status', [
  'queued',
  'running',
  'succeeded',
  'failed',
  'expired',
]);

export interface ExportPart {
  key: string;
  bytes: number;
  files: number;
}

/** 組織のデータの書き出し（ZIP を分けて保存し、期限まで管理者がダウンロードできる） */
export const orgExports = pgTable(
  'org_exports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    status: exportStatus('status').notNull().default('queued'),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    requestedByName: text('requested_by_name').notNull(),
    jobId: uuid('job_id'),
    parts: jsonb('parts').$type<ExportPart[]>().notNull().default([]),
    totalBytes: bigint('total_bytes', { mode: 'number' }).notNull().default(0),
    error: jsonb('error').$type<{ code: string; message: string }>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('org_exports_org_idx').on(t.orgId, t.createdAt)],
);
export type OrgExport = typeof orgExports.$inferSelect;
