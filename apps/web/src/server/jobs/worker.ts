import { randomUUID } from 'node:crypto';
import os from 'node:os';
import type { Database } from '../db/client';
import { hideQueryValues } from '../db/query-error';
import type { Job } from '../db/schema';
import { log } from '../log';
import { claimNextJob, completeJob, failJob, heartbeatJob, type JobFailure } from './queue';

/** ハンドラーが投げる既知のエラー。retryable=false なら再試行しない。 */
export class JobError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'JobError';
  }
}

export interface JobContext {
  job: Job;
  db: Database;
  /** 中止要求・タイムアウト・ロック喪失で中断される。長い処理は定期的に確認すること。 */
  signal: AbortSignal;
}

export interface JobHandler {
  type: string;
  /**
   * 少なくとも1回実行（at-least-once）。ワーカー停止で再実行され得るため、
   * ハンドラーは冪等に書く（同じジョブIDで2回実行しても結果が重複しない）。
   */
  run(ctx: JobContext): Promise<unknown>;
}

export interface WorkerOptions {
  db: Database;
  handlers: JobHandler[];
  workerId?: string;
  concurrency?: number;
  pollIntervalMs?: number;
  leaseMs?: number;
  /** 試験用：指定した組織のジョブだけを処理する（本番では指定しない） */
  orgIds?: string[];
  /** 再試行の上限に達して失敗したときに呼ぶ（運営者への知らせ。失敗してもジョブの記録には影響しない） */
  onJobFailed?: (job: Job, failure: JobFailure) => Promise<unknown>;
  /** An attempt has failed, and another one follows. Errors in it do not matter to the job either */
  onJobRetry?: (job: Job, failure: JobFailure) => Promise<unknown>;
}

function toFailure(err: unknown, signal: AbortSignal): JobFailure {
  const reason = signal.aborted ? signal.reason : undefined;
  const source = reason instanceof JobError ? reason : err;
  if (source instanceof JobError) {
    return { message: source.message, code: source.code, retryable: source.retryable };
  }
  // 記録した理由は、運営者へのメールと画面に出る
  hideQueryValues(source);
  const message = source instanceof Error ? source.message : String(source);
  // 未分類のエラーは一時障害とみなし、上限回数まで再試行する。
  return { message, code: 'unexpected', retryable: true };
}

export class JobWorker {
  readonly workerId: string;
  private readonly db: Database;
  private readonly handlers: Map<string, JobHandler>;
  private readonly concurrency: number;
  private readonly pollIntervalMs: number;
  private readonly leaseMs: number;
  private readonly orgIds: string[] | undefined;
  private readonly onJobFailed: WorkerOptions['onJobFailed'];
  private readonly onJobRetry: WorkerOptions['onJobRetry'];
  private running = false;
  private readonly inFlight = new Set<Promise<void>>();
  private wakeUp: (() => void) | null = null;

  constructor(opts: WorkerOptions) {
    this.db = opts.db;
    this.handlers = new Map(opts.handlers.map((h) => [h.type, h]));
    this.workerId = opts.workerId ?? `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
    this.concurrency = opts.concurrency ?? 4;
    this.pollIntervalMs = opts.pollIntervalMs ?? 1000;
    this.leaseMs = opts.leaseMs ?? 30_000;
    this.orgIds = opts.orgIds;
    this.onJobFailed = opts.onJobFailed;
    this.onJobRetry = opts.onJobRetry;
  }

  /** 稼働状況（ワーカーの稼働確認に使う） */
  status() {
    return { workerId: this.workerId, running: this.running, inFlight: this.inFlight.size };
  }

  /** 1件取得して完了まで実行する。実行したジョブがなければ false。 */
  async runOnce(): Promise<boolean> {
    const job = await claimNextJob(
      this.db,
      this.workerId,
      [...this.handlers.keys()],
      this.leaseMs,
      this.orgIds,
    );
    if (!job) return false;
    await this.execute(job);
    return true;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    log.info('worker started', {
      workerId: this.workerId,
      concurrency: this.concurrency,
      types: [...this.handlers.keys()],
    });
    void this.loop();
  }

  /** 新規取得を止め、実行中ジョブの終了を最大 graceMs 待つ。残りはリース切れ後に他ワーカーが再実行する。 */
  async stop(graceMs = 25_000): Promise<void> {
    this.running = false;
    this.wakeUp?.();
    const all = Promise.allSettled([...this.inFlight]);
    await Promise.race([all, new Promise((r) => setTimeout(r, graceMs))]);
    log.info('worker stopped', { workerId: this.workerId, remaining: this.inFlight.size });
  }

  private async loop(): Promise<void> {
    while (this.running) {
      if (this.inFlight.size >= this.concurrency) {
        await Promise.race(this.inFlight);
        continue;
      }
      let job: Job | null = null;
      try {
        job = await claimNextJob(
          this.db,
          this.workerId,
          [...this.handlers.keys()],
          this.leaseMs,
          this.orgIds,
        );
      } catch (err) {
        log.error('job claim failed', { err });
      }
      if (job) {
        const p = this.execute(job).finally(() => this.inFlight.delete(p));
        this.inFlight.add(p);
        continue;
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.pollIntervalMs);
        this.wakeUp = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wakeUp = null;
    }
  }

  private async execute(job: Job): Promise<void> {
    const handler = this.handlers.get(job.type);
    const controller = new AbortController();
    const started = Date.now();
    const fields = { jobId: job.id, type: job.type, attempt: job.attempts, orgId: job.orgId };

    const timeout = setTimeout(
      () => controller.abort(new JobError('処理が制限時間を超えました', 'timeout', true)),
      job.timeoutMs,
    );
    const heartbeat = setInterval(
      () => {
        heartbeatJob(this.db, job.id, this.workerId, this.leaseMs)
          .then((state) => {
            if (!state) controller.abort(new JobError('ロックを失いました', 'lock_lost', false));
            else if (state.cancelRequested)
              controller.abort(new JobError('利用者により中止されました', 'cancelled', false));
          })
          .catch((err) => log.warn('job heartbeat failed', { ...fields, err }));
      },
      Math.max(250, Math.floor(this.leaseMs / 3)),
    );

    try {
      if (!handler) throw new JobError(`未登録のジョブ種別: ${job.type}`, 'unknown_type', false);
      const aborted = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {
          once: true,
        });
      });
      const result = await Promise.race([
        handler.run({ job, db: this.db, signal: controller.signal }),
        aborted,
      ]);
      const ok = await completeJob(this.db, job.id, this.workerId, result);
      if (ok) log.info('job succeeded', { ...fields, ms: Date.now() - started });
      else log.warn('job completed after lock was lost; result discarded', fields);
    } catch (err) {
      const failure = toFailure(err, controller.signal);
      if (failure.code === 'lock_lost') {
        log.warn('job lock lost', fields);
        return;
      }
      const outcome = await failJob(this.db, job, this.workerId, failure).catch((e) => {
        log.error('job failure could not be recorded', { ...fields, err: e });
        return 'lost' as const;
      });
      log.warn('job failed', { ...fields, outcome, code: failure.code, message: failure.message });
      let hook: WorkerOptions['onJobFailed'];
      if (outcome === 'failed') hook = this.onJobFailed;
      if (outcome === 'retry') hook = this.onJobRetry;
      await hook?.(job, failure).catch((e) =>
        log.error('job failure hook failed', { ...fields, err: String(e) }),
      );
    } finally {
      clearTimeout(timeout);
      clearInterval(heartbeat);
    }
  }
}
