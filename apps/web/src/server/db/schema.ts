import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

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
    /** 組織に属するジョブは組織IDを持つ（M02で外部キーを追加）。システムジョブはnull。 */
    orgId: uuid('org_id'),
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
