import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import type { Tx } from '../db/tenant';
import { jobs, type Job } from '../db/schema';

export interface EnqueueOptions {
  type: string;
  payload?: Record<string, unknown>;
  orgId?: string | null;
  /** 同じ type + キーの再送は既存ジョブを返す（重複送信の抑止）。 */
  idempotencyKey?: string;
  priority?: number;
  maxAttempts?: number;
  timeoutMs?: number;
  runAt?: Date;
}

export interface EnqueueResult {
  job: Job;
  /** false のとき、重複送信として既存ジョブを返した。 */
  created: boolean;
}

/** 呼び出し元のトランザクション内でも積める（業務処理と同時に確定させるため）。 */
export async function enqueueJob(db: Database | Tx, opts: EnqueueOptions): Promise<EnqueueResult> {
  const inserted = await db
    .insert(jobs)
    .values({
      type: opts.type,
      payload: opts.payload ?? {},
      orgId: opts.orgId ?? null,
      idempotencyKey: opts.idempotencyKey ?? null,
      priority: opts.priority ?? 100,
      maxAttempts: opts.maxAttempts ?? 3,
      timeoutMs: opts.timeoutMs ?? 60_000,
      runAt: opts.runAt ?? new Date(),
    })
    .onConflictDoNothing({
      target: [jobs.type, jobs.idempotencyKey],
      where: sql`${jobs.idempotencyKey} is not null`,
    })
    .returning();

  if (inserted[0]) return { job: inserted[0], created: true };

  const [existing] = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.type, opts.type), eq(jobs.idempotencyKey, opts.idempotencyKey ?? '')));
  if (!existing) throw new Error('重複ジョブの取得に失敗しました');
  return { job: existing, created: false };
}

/**
 * 実行可能なジョブを1件取得してロックする。
 * - queued で run_at を過ぎたもの
 * - running だがリース期限切れ（ワーカー停止）のもの → 再実行扱い
 * FOR UPDATE SKIP LOCKED により複数ワーカーでも同じジョブを二重取得しない。
 */
export async function claimNextJob(
  db: Database,
  workerId: string,
  types: string[],
  leaseMs: number,
  /** 試験用：指定した組織のジョブだけを取る（同じDBを並行して使う試験どうしで取り合わないため） */
  orgIds?: string[],
): Promise<Job | null> {
  if (types.length === 0) return null;
  const orgFilter =
    orgIds && orgIds.length > 0
      ? sql`and org_id in (${sql.join(
          orgIds.map((o) => sql`${o}::uuid`),
          sql`, `,
        )})`
      : sql``;
  const typeList = sql.join(
    types.map((t) => sql`${t}`),
    sql`, `,
  );
  const result = await db.execute<Record<string, unknown>>(sql`
    update jobs set
      status = 'running',
      attempts = attempts + 1,
      locked_by = ${workerId},
      lease_expires_at = now() + (${leaseMs} * interval '1 millisecond'),
      started_at = coalesce(started_at, now()),
      updated_at = now()
    where id = (
      select id from jobs
      where type in (${typeList})
        ${orgFilter}
        and cancel_requested = false
        and (
          (status = 'queued' and run_at <= now())
          or (status = 'running' and lease_expires_at < now())
        )
      order by priority asc, run_at asc
      for update skip locked
      limit 1
    )
    returning id
  `);
  const id = result.rows[0]?.id as string | undefined;
  if (!id) return null;
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id));
  return job ?? null;
}

/** リースを延長し、中止要求の有無を返す。ロックを失っていれば null。 */
export async function heartbeatJob(
  db: Database,
  jobId: string,
  workerId: string,
  leaseMs: number,
): Promise<{ cancelRequested: boolean } | null> {
  const rows = await db
    .update(jobs)
    .set({
      leaseExpiresAt: sql`now() + (${leaseMs} * interval '1 millisecond')`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(jobs.id, jobId), eq(jobs.lockedBy, workerId), eq(jobs.status, 'running')))
    .returning({ cancelRequested: jobs.cancelRequested });
  return rows[0] ?? null;
}

/** 完了を記録する。ロックを失っている（他ワーカーが再取得した）場合は false。 */
export async function completeJob(
  db: Database,
  jobId: string,
  workerId: string,
  result: unknown,
): Promise<boolean> {
  const rows = await db
    .update(jobs)
    .set({
      status: 'succeeded',
      result: result ?? null,
      lockedBy: null,
      leaseExpiresAt: null,
      finishedAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(jobs.id, jobId), eq(jobs.lockedBy, workerId), eq(jobs.status, 'running')))
    .returning({ id: jobs.id });
  return rows.length > 0;
}

export interface JobFailure {
  message: string;
  code?: string;
  retryable: boolean;
}

/** 失敗時の再試行間隔（指数バックオフ、上限5分）。 */
export function retryDelayMs(attempt: number): number {
  return Math.min(1000 * 2 ** Math.max(0, attempt - 1), 5 * 60_000);
}

export async function failJob(
  db: Database,
  job: Pick<Job, 'id' | 'attempts' | 'maxAttempts'>,
  workerId: string,
  failure: JobFailure,
): Promise<'retry' | 'failed' | 'cancelled' | 'lost'> {
  const lastError = { message: failure.message, code: failure.code, retryable: failure.retryable };

  if (failure.code === 'cancelled') {
    const rows = await db
      .update(jobs)
      .set({
        status: 'cancelled',
        lastError,
        lockedBy: null,
        leaseExpiresAt: null,
        finishedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(jobs.id, job.id), eq(jobs.lockedBy, workerId), eq(jobs.status, 'running')))
      .returning({ id: jobs.id });
    return rows.length > 0 ? 'cancelled' : 'lost';
  }

  const willRetry = failure.retryable && job.attempts < job.maxAttempts;
  const rows = await db
    .update(jobs)
    .set(
      willRetry
        ? {
            status: 'queued',
            lastError,
            lockedBy: null,
            leaseExpiresAt: null,
            runAt: sql`now() + (${retryDelayMs(job.attempts)} * interval '1 millisecond')`,
            updatedAt: sql`now()`,
          }
        : {
            status: 'failed',
            lastError,
            lockedBy: null,
            leaseExpiresAt: null,
            finishedAt: sql`now()`,
            updatedAt: sql`now()`,
          },
    )
    .where(and(eq(jobs.id, job.id), eq(jobs.lockedBy, workerId), eq(jobs.status, 'running')))
    .returning({ id: jobs.id });
  if (rows.length === 0) return 'lost';
  return willRetry ? 'retry' : 'failed';
}

/**
 * 中止要求。待機中なら即中止、実行中ならハンドラーへ通知（次のハートビートで検知）。
 * 完了済みのジョブは変更しない。
 */
export async function requestJobCancel(
  db: Database | Tx,
  jobId: string,
): Promise<'cancelled' | 'requested' | 'already_finished' | 'not_found'> {
  const queued = await db
    .update(jobs)
    .set({
      status: 'cancelled',
      cancelRequested: true,
      finishedAt: sql`now()`,
      updatedAt: sql`now()`,
      lastError: { message: '利用者により中止されました', code: 'cancelled', retryable: false },
    })
    .where(and(eq(jobs.id, jobId), eq(jobs.status, 'queued')))
    .returning({ id: jobs.id });
  if (queued.length > 0) return 'cancelled';

  const running = await db
    .update(jobs)
    .set({ cancelRequested: true, updatedAt: sql`now()` })
    .where(and(eq(jobs.id, jobId), eq(jobs.status, 'running')))
    .returning({ id: jobs.id });
  if (running.length > 0) return 'requested';

  const [existing] = await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.id, jobId));
  return existing ? 'already_finished' : 'not_found';
}

export async function getJob(db: Database | Tx, jobId: string): Promise<Job | null> {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
  return job ?? null;
}
