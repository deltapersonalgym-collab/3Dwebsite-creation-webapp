import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { jobs } from '../db/schema';
import {
  claimNextJob,
  completeJob,
  enqueueJob,
  failJob,
  getJob,
  requestJobCancel,
  retryDelayMs,
} from './queue';
import { JobError, JobWorker, type JobHandler } from './worker';

const { db, close } = testDb();
afterAll(close);

/** 試験ごとに固有のジョブ種別を使い、他の試験のジョブを取得しない。 */
const uniqueType = (name: string) => `test.${name}.${randomUUID().slice(0, 8)}`;

describe('enqueueJob', () => {
  it('同じ冪等キーの再送は既存ジョブを返す', async () => {
    const type = uniqueType('idem');
    const a = await enqueueJob(db, { type, idempotencyKey: 'k1', payload: { n: 1 } });
    const b = await enqueueJob(db, { type, idempotencyKey: 'k1', payload: { n: 2 } });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.job.id).toBe(a.job.id);
    expect(b.job.payload).toEqual({ n: 1 });
    const c = await enqueueJob(db, { type, idempotencyKey: 'k2' });
    expect(c.created).toBe(true);
    expect(c.job.id).not.toBe(a.job.id);
  });

  it('冪等キーなしは毎回新規作成する', async () => {
    const type = uniqueType('noidem');
    const a = await enqueueJob(db, { type });
    const b = await enqueueJob(db, { type });
    expect(a.job.id).not.toBe(b.job.id);
  });
});

describe('claimNextJob', () => {
  it('組織を指定すると、その組織のジョブだけを取得する（試験の並行実行用）', async () => {
    const type = uniqueType('scope');
    const a = await createOwner(db, { orgName: '取得範囲A' });
    const b = await createOwner(db, { orgName: '取得範囲B' });
    await enqueueJob(db, { type, orgId: a.ctx.orgId, priority: 0 });
    await enqueueJob(db, { type, orgId: b.ctx.orgId, priority: 10 });
    const onlyB = await claimNextJob(db, 'w', [type], 30_000, [b.ctx.orgId]);
    expect(onlyB?.orgId).toBe(b.ctx.orgId);
    expect(await claimNextJob(db, 'w', [type], 30_000, [b.ctx.orgId])).toBeNull();
    expect((await claimNextJob(db, 'w', [type], 30_000))?.orgId).toBe(a.ctx.orgId);
  });

  it('並行して取得しても同じジョブを二重に取得しない', async () => {
    const type = uniqueType('race');
    await enqueueJob(db, { type });
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => claimNextJob(db, `w${i}`, [type], 30_000)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('優先度の高い順に取得し、実行予定前のジョブは取得しない', async () => {
    const type = uniqueType('order');
    await enqueueJob(db, { type, priority: 50, payload: { name: 'low' } });
    await enqueueJob(db, { type, priority: 10, payload: { name: 'high' } });
    await enqueueJob(db, { type, priority: 0, runAt: new Date(Date.now() + 60_000) });
    const first = await claimNextJob(db, 'w', [type], 30_000);
    const second = await claimNextJob(db, 'w', [type], 30_000);
    const third = await claimNextJob(db, 'w', [type], 30_000);
    expect(first?.payload).toEqual({ name: 'high' });
    expect(second?.payload).toEqual({ name: 'low' });
    expect(third).toBeNull();
  });

  it('リース切れの実行中ジョブは別ワーカーが再取得し、元のワーカーの完了は破棄される', async () => {
    const type = uniqueType('lease');
    const { job } = await enqueueJob(db, { type });
    const claimed = await claimNextJob(db, 'worker-a', [type], 30_000);
    expect(claimed?.id).toBe(job.id);
    await db
      .update(jobs)
      .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
      .where(eq(jobs.id, job.id));
    const reclaimed = await claimNextJob(db, 'worker-b', [type], 30_000);
    expect(reclaimed?.id).toBe(job.id);
    expect(reclaimed?.attempts).toBe(2);
    expect(await completeJob(db, job.id, 'worker-a', { from: 'a' })).toBe(false);
    expect(await completeJob(db, job.id, 'worker-b', { from: 'b' })).toBe(true);
    const done = await getJob(db, job.id);
    expect(done?.status).toBe('succeeded');
    expect(done?.result).toEqual({ from: 'b' });
  });
});

describe('failJob', () => {
  it('再試行可能な失敗は上限まで待機に戻し、上限で failed にする', async () => {
    const type = uniqueType('retry');
    await enqueueJob(db, { type, maxAttempts: 2 });
    const first = await claimNextJob(db, 'w', [type], 30_000);
    expect(await failJob(db, first!, 'w', { message: 'boom', retryable: true })).toBe('retry');
    const afterFirst = await getJob(db, first!.id);
    expect(afterFirst?.status).toBe('queued');
    expect(afterFirst!.runAt.getTime()).toBeGreaterThan(Date.now());

    await db
      .update(jobs)
      .set({ runAt: sql`now()` })
      .where(eq(jobs.id, first!.id));
    const second = await claimNextJob(db, 'w', [type], 30_000);
    expect(second?.attempts).toBe(2);
    expect(await failJob(db, second!, 'w', { message: 'boom', retryable: true })).toBe('failed');
    const final = await getJob(db, first!.id);
    expect(final?.status).toBe('failed');
    expect(final?.lastError?.message).toBe('boom');
  });

  it('再試行不可の失敗は即 failed', async () => {
    const type = uniqueType('fatal');
    await enqueueJob(db, { type, maxAttempts: 5 });
    const job = await claimNextJob(db, 'w', [type], 30_000);
    expect(await failJob(db, job!, 'w', { message: 'invalid', retryable: false })).toBe('failed');
  });

  it('再試行間隔は指数的に伸び、上限がある', () => {
    expect(retryDelayMs(1)).toBe(1000);
    expect(retryDelayMs(2)).toBe(2000);
    expect(retryDelayMs(3)).toBe(4000);
    expect(retryDelayMs(30)).toBe(5 * 60_000);
  });
});

describe('requestJobCancel', () => {
  it('待機中のジョブは即中止され、取得されない', async () => {
    const type = uniqueType('cancelq');
    const { job } = await enqueueJob(db, { type });
    expect(await requestJobCancel(db, job.id)).toBe('cancelled');
    expect(await claimNextJob(db, 'w', [type], 30_000)).toBeNull();
    expect((await getJob(db, job.id))?.status).toBe('cancelled');
  });

  it('存在しないジョブ・完了済みジョブを区別する', async () => {
    expect(await requestJobCancel(db, randomUUID())).toBe('not_found');
    const type = uniqueType('cancel-done');
    const { job } = await enqueueJob(db, { type });
    await claimNextJob(db, 'w', [type], 30_000);
    await completeJob(db, job.id, 'w', null);
    expect(await requestJobCancel(db, job.id)).toBe('already_finished');
  });
});

describe('JobWorker', () => {
  function worker(handlers: JobHandler[]) {
    return new JobWorker({ db, handlers, workerId: `test-${randomUUID()}`, leaseMs: 1000 });
  }

  it('ハンドラーの結果を記録する', async () => {
    const type = uniqueType('ok');
    const { job } = await enqueueJob(db, { type, payload: { x: 2 } });
    const w = worker([{ type, run: async ({ job }) => ({ doubled: Number(job.payload.x) * 2 }) }]);
    expect(await w.runOnce()).toBe(true);
    const done = await getJob(db, job.id);
    expect(done?.status).toBe('succeeded');
    expect(done?.result).toEqual({ doubled: 4 });
    expect(done?.finishedAt).toBeInstanceOf(Date);
  });

  it('JobError(retryable=false) は再試行しない', async () => {
    const type = uniqueType('joberr');
    const { job } = await enqueueJob(db, { type, maxAttempts: 3 });
    const w = worker([
      {
        type,
        run: async () => {
          throw new JobError('入力が不正です', 'invalid_input', false);
        },
      },
    ]);
    await w.runOnce();
    const done = await getJob(db, job.id);
    expect(done?.status).toBe('failed');
    expect(done?.lastError).toMatchObject({ code: 'invalid_input', retryable: false });
  });

  it('制限時間を超えたジョブを中断し、再試行に回す', async () => {
    const type = uniqueType('timeout');
    const { job } = await enqueueJob(db, { type, timeoutMs: 200, maxAttempts: 2 });
    const w = worker([{ type, run: () => new Promise((r) => setTimeout(r, 5_000)) }]);
    const started = Date.now();
    await w.runOnce();
    expect(Date.now() - started).toBeLessThan(3_000);
    const after = await getJob(db, job.id);
    expect(after?.status).toBe('queued');
    expect(after?.lastError?.code).toBe('timeout');
  });

  it('実行中の中止要求をハートビートで検知して中止する', async () => {
    const type = uniqueType('cancelr');
    const { job } = await enqueueJob(db, { type });
    let sawAbort = false;
    const w = worker([
      {
        type,
        run: ({ signal }) =>
          new Promise((resolve) => {
            signal.addEventListener('abort', () => {
              sawAbort = true;
              resolve(null);
            });
          }),
      },
    ]);
    const running = w.runOnce();
    await new Promise((r) => setTimeout(r, 100));
    expect(await requestJobCancel(db, job.id)).toBe('requested');
    await running;
    expect(sawAbort).toBe(true);
    const after = await getJob(db, job.id);
    expect(after?.status).toBe('cancelled');
  });

  it('start/stop で継続的に処理し、停止後は取得しない', async () => {
    const type = uniqueType('loop');
    const ids = await Promise.all([1, 2, 3].map(() => enqueueJob(db, { type })));
    const w = new JobWorker({
      db,
      workerId: 'loop',
      pollIntervalMs: 50,
      concurrency: 2,
      handlers: [{ type, run: async () => 'ok' }],
    });
    w.start();
    await expect
      .poll(
        async () => {
          const rows = await Promise.all(ids.map(({ job }) => getJob(db, job.id)));
          return rows.every((r) => r?.status === 'succeeded');
        },
        { timeout: 5_000 },
      )
      .toBe(true);
    await w.stop(1000);
    const late = await enqueueJob(db, { type });
    await new Promise((r) => setTimeout(r, 200));
    expect((await getJob(db, late.job.id))?.status).toBe('queued');
  });
});
