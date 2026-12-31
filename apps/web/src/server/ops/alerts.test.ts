import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createOwner } from '../../../test/factories';
import { ownDb } from '../../../test/db';
import { runAdminCommand } from '../admin';
import { auditEvents, emailOutbox, jobs, type Job } from '../db/schema';
import { withSystem } from '../db/tenant';
import { enqueueJob, type JobFailure } from '../jobs/queue';
import { JobError, JobWorker, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import {
  alertForJobFailure,
  alertOnJobFailure,
  alertOnJobRetry,
  createOpsAlertHandler,
  OPS_ALERT_JOB,
  raiseOpsAlert,
} from './alerts';

// Whether mail goes out at all is read from all mail there is
const { db, close } = await ownDb();
let orgId = '';
let opEmail = '';
let handler: JobHandler;

beforeAll(async () => {
  const owner = await createOwner(db, { orgName: '障害の知らせ' });
  orgId = owner.org.id;
  const op = await createOwner(db, { orgName: '運営（知らせ）' });
  opEmail = op.user.email;
  await runAdminCommand(db, ['operator', 'grant', opEmail]);
  // ほかの試験の運営者にメールを送らない（宛先の絞り込み以外は本番と同じ処理）
  handler = createOpsAlertHandler({ only: [opEmail] });
});
afterAll(close);
afterEach(() => vi.restoreAllMocks());

const fakeJob = (type: string, extra: Partial<Job> = {}) =>
  ({ id: randomUUID(), type, orgId, attempts: 3, payload: {}, ...extra }) as Job;

async function alertJobs(kind: string) {
  return withSystem(db, (tx) =>
    tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.type, OPS_ALERT_JOB), sql`${jobs.payload}->>'kind' = ${kind}`)),
  );
}

async function deliver(job: Job) {
  return handler.run({ job, db, signal: new AbortController().signal });
}

async function opsMails(kind: string) {
  return withSystem(db, (tx) =>
    tx
      .select()
      .from(emailOutbox)
      .where(and(eq(emailOutbox.toAddress, opEmail), eq(emailOutbox.kind, kind))),
  );
}

describe('運営者への障害の知らせ（M10）', () => {
  it('推論サーバーの停止：再試行の上限の後に、運営者へメール（1時間に1件）とログ（毎回 error）', async () => {
    const errors = vi.spyOn(log, 'error');
    // ワーカーが ai.run を最後まで失敗させる（推論サーバーに接続できない）。この組織のジョブだけを処理する
    const worker = new JobWorker({
      db,
      handlers: [
        {
          type: 'ai.run',
          async run() {
            throw new JobError('推論サーバーに接続できませんでした', 'ai_unavailable', false);
          },
        },
      ],
      orgIds: [orgId],
      pollIntervalMs: 50,
      onJobFailed: (job, failure) => alertOnJobFailure(db, job, failure),
    });
    const queued = await Promise.all(
      [1, 2].map(() =>
        withSystem(db, (tx) => enqueueJob(tx, { type: 'ai.run', orgId, maxAttempts: 1 })),
      ),
    );
    worker.start();
    await vi.waitFor(
      async () => {
        const rows = await withSystem(db, (tx) =>
          tx.select().from(jobs).where(eq(jobs.orgId, orgId)),
        );
        const mine = rows.filter((r) => queued.some((q) => q.job.id === r.id));
        expect(mine.every((r) => r.status === 'failed')).toBe(true);
      },
      { timeout: 10_000, interval: 100 },
    );
    await worker.stop();

    // 2件失敗しても、知らせのジョブは1件。ログは2回
    const alerts = await alertJobs('ai.unavailable');
    expect(alerts).toHaveLength(1);
    expect(errors.mock.calls.filter((c) => c[0] === 'ops.alert')).toHaveLength(2);
    expect(errors.mock.calls.find((c) => c[0] === 'ops.alert')?.[1]).toMatchObject({
      kind: 'ai.unavailable',
      type: 'ai.run',
      code: 'ai_unavailable',
    });

    expect(await deliver(alerts[0]!)).toEqual({ notified: 1 });
    const [mail] = await opsMails('ops.ai.unavailable');
    expect(mail?.subject).toBe('［運営・障害］推論サーバーに接続できず、AIの依頼が失敗しています');
    expect(mail?.bodyText).toContain(
      '手動の編集・公開・公開サイト・問い合わせの受付は影響を受けません',
    );
    expect(mail?.bodyText).toContain('AI_ENABLED=false');
    expect(mail?.bodyText).toContain(`組織ID：${orgId}`);
  });

  it('再試行で回復したジョブは知らせない', async () => {
    const hook = vi.fn(async () => true);
    const again = vi.fn(async (_job: Job, _failure: JobFailure) => true);
    let calls = 0;
    const type = `test.flaky.${randomUUID().slice(0, 8)}`;
    const worker = new JobWorker({
      db,
      handlers: [
        {
          type,
          async run() {
            calls += 1;
            if (calls === 1) throw new Error('一時的な失敗');
            return { ok: true };
          },
        },
      ],
      orgIds: [orgId],
      pollIntervalMs: 50,
      onJobFailed: hook,
      onJobRetry: again,
    });
    const { job } = await withSystem(db, (tx) => enqueueJob(tx, { type, orgId, maxAttempts: 2 }));
    // 再試行の間隔（1秒）を待たずに済むよう、失敗の後に実行時刻を今に戻す
    worker.start();
    await vi.waitFor(
      async () => {
        const [row] = await withSystem(db, (tx) =>
          tx.select().from(jobs).where(eq(jobs.id, job.id)),
        );
        if (row?.status === 'queued' && row.attempts === 1)
          await withSystem(db, (tx) =>
            tx.update(jobs).set({ runAt: new Date() }).where(eq(jobs.id, job.id)),
          );
        expect(row?.status).toBe('succeeded');
      },
      { timeout: 10_000, interval: 100 },
    );
    await worker.stop();
    expect(hook).not.toHaveBeenCalled();
    // Whoever wants to know of a single attempt is told
    expect(again).toHaveBeenCalledTimes(1);
    expect(again.mock.calls[0]).toMatchObject([
      { id: job.id, attempts: 1 },
      { message: '一時的な失敗', retryable: true },
    ]);
  });

  it('知らせる失敗・知らせない失敗の区別', () => {
    const f = (code: string) => ({ code, message: 'x', retryable: false });
    // 運営者が動くもの
    expect(alertForJobFailure(fakeJob('ai.run'), f('ai_timeout'))?.kind).toBe('ai.unavailable');
    expect(alertForJobFailure(fakeJob('ai.run'), f('ai_rate_limited'))?.kind).toBe(
      'ai.unavailable',
    );
    expect(alertForJobFailure(fakeJob('site.publish'), f('publish_build_failed'))?.kind).toBe(
      'publish.failed',
    );
    expect(alertForJobFailure(fakeJob('domain.certificate'), f('cert_api_error'))?.kind).toBe(
      'cert.api',
    );
    for (const type of [
      'billing.event',
      'billing.reconcile',
      'org.export',
      'org.delete',
      'domain.certificate_remove',
    ])
      expect(alertForJobFailure(fakeJob(type), f('anything'))).toMatchObject({
        kind: 'job.failed',
        key: type,
      });
    expect(alertForJobFailure(fakeJob('form.deliver'), f('unexpected'))?.kind).toBe('job.failed');
    // 顧客の画面で状態と再送を示しているもの・利用者の操作の結果は知らせない
    expect(alertForJobFailure(fakeJob('ai.run'), f('ai_invalid_output'))).toBeNull();
    expect(alertForJobFailure(fakeJob('ai.run'), f('ai_budget_exceeded'))).toBeNull();
    expect(alertForJobFailure(fakeJob('site.publish'), f('publish_check_failed'))).toBeNull();
    expect(alertForJobFailure(fakeJob('domain.certificate'), f('txt_not_found'))).toBeNull();
    expect(alertForJobFailure(fakeJob('form.deliver'), f('crm_http_error'))).toBeNull();
    expect(alertForJobFailure(fakeJob('extension.deliver'), f('webhook_network'))).toBeNull();
    expect(alertForJobFailure(fakeJob('org.delete'), f('cancelled'))).toBeNull();
    // 知らせ自体の失敗はログだけ
    expect(alertForJobFailure(fakeJob(OPS_ALERT_JOB), f('unexpected'))).toBeNull();
  });

  it('メールが送れないときは知らせ、知らせのメール自体が送れないときはログだけにする', async () => {
    const errors = vi.spyOn(log, 'error');
    const [normal, alertMail] = await withSystem(db, (tx) =>
      tx
        .insert(emailOutbox)
        .values([
          { toAddress: 'x@example.test', subject: '招待', bodyText: '…', kind: 'invitation' },
          { toAddress: opEmail, subject: '知らせ', bodyText: '…', kind: 'ops.ai.unavailable' },
        ])
        .returning(),
    );
    const failure = { code: 'unexpected', message: 'connect ECONNREFUSED', retryable: true };
    expect(
      await alertOnJobFailure(
        db,
        fakeJob('email.send', { orgId: null, payload: { outboxId: alertMail!.id } }),
        failure,
      ),
    ).toBe(false);
    expect(errors.mock.calls.some((c) => c[0] === 'ops.alert_mail_failed')).toBe(true);
    expect(await alertJobs('mail.failed')).toHaveLength(0);

    expect(
      await alertOnJobFailure(
        db,
        fakeJob('email.send', { orgId: null, payload: { outboxId: normal!.id } }),
        failure,
      ),
    ).toBe(true);
    const [job] = await alertJobs('mail.failed');
    await deliver(job!);
    const [mail] = await opsMails('ops.mail.failed');
    expect(mail?.bodyText).toContain('SMTP_URL');
  });

  it('says why a mail was given up, because what helps is different', async () => {
    const texts: Record<string, string> = {};
    for (const code of ['unexpected', 'mail_expired', 'mail_refused', 'mail_rejected']) {
      const [mail] = await withSystem(db, (tx) =>
        tx
          .insert(emailOutbox)
          .values({ toAddress: 'x@example.test', subject: '-', bodyText: '-', kind: 'invitation' })
          .returning(),
      );
      vi.setSystemTime(new Date('2027-03-01T03:10:00Z'));
      const job = fakeJob('email.send', { orgId: null, payload: { outboxId: mail!.id } });
      await alertOnJobFailure(db, job, { code, message: '550', retryable: false });
      vi.useRealTimers();
      const [alert] = (await alertJobs('mail.failed')).filter((a) =>
        String(a.payload.text).includes(job.id),
      );
      texts[code] = String(alert?.payload.text);
    }
    // One of each kind in the same hour: a wrong address must not hide that all mail is lost
    expect(texts.unexpected).toContain('mail retry all');
    expect(texts.mail_expired).toContain('期限');
    expect(texts.mail_refused).toContain('アドレス');
    expect(texts.mail_rejected).toContain('ほかのメールは送れています');
    expect(texts.mail_rejected).toContain('mail retry <ID>');
    for (const text of Object.values(texts)) expect(text).toContain('mail list');
  });

  it('同じ種類でもキーが違えば別に知らせ、次の時間帯には改めて知らせる。運営者がいなければログに残す', async () => {
    const kind = `test.${randomUUID().slice(0, 8)}`;
    const at = new Date('2026-12-08T03:10:00Z');
    const base = { kind, subject: '試験', text: '本文' };
    expect(await raiseOpsAlert(db, { ...base, key: 'a' }, at)).toBe(true);
    expect(await raiseOpsAlert(db, { ...base, key: 'a' }, new Date('2026-12-08T03:59:00Z'))).toBe(
      false,
    );
    expect(await raiseOpsAlert(db, { ...base, key: 'b' }, at)).toBe(true);
    expect(await raiseOpsAlert(db, { ...base, key: 'a' }, new Date('2026-12-08T04:00:00Z'))).toBe(
      true,
    );
    expect(await alertJobs(kind)).toHaveLength(3);

    const errors = vi.spyOn(log, 'error');
    const none = createOpsAlertHandler({ only: ['nobody@example.test'] });
    const [job] = await alertJobs(kind);
    expect(await none.run({ job: job!, db, signal: new AbortController().signal })).toEqual({
      notified: 0,
    });
    expect(errors.mock.calls.some((c) => c[0] === 'ops.alert_no_operator')).toBe(true);
  });

  it('運用のコマンドで試験の知らせを出せる（ログとメール。実行ごとに送る）', async () => {
    const errors = vi.spyOn(log, 'error');
    const before = (await alertJobs('test')).length;
    const r1 = await runAdminCommand(db, ['ops', 'test-alert']);
    expect(r1.code).toBe(0);
    expect(r1.message).toContain('試験の知らせを出しました');
    expect(
      errors.mock.calls.some(
        (c) => c[0] === 'ops.alert' && (c[1] as { kind?: string })?.kind === 'test',
      ),
    ).toBe(true);
    // 続けて実行しても送る（1時間に1件にまとめない）
    expect((await runAdminCommand(db, ['ops', 'test-alert'])).code).toBe(0);
    const queued = await alertJobs('test');
    expect(queued).toHaveLength(before + 2);
    errors.mockClear();
    await deliver(queued.at(-1)!);
    // ワーカーのログにも出す（配備先のログの監視で確かめる経路）
    expect(
      errors.mock.calls.some(
        (c) =>
          c[0] === 'ops.alert' &&
          (c[1] as { kind?: string; via?: string })?.kind === 'test' &&
          (c[1] as { via?: string })?.via === 'worker',
      ),
    ).toBe(true);
    const [mail] = await opsMails('ops.test');
    expect(mail?.subject).toBe('［運営・試験］知らせの試験（運用のコマンド）');
    const audit = await withSystem(db, (tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.action, 'platform.ops_test_alert')),
    );
    expect(audit.length).toBeGreaterThanOrEqual(2);
    expect((await runAdminCommand(db, ['ops', 'unknown'])).code).toBe(2);
  });

  describe('while mail is waiting', () => {
    const failure = { code: 'unexpected', message: 'connect ECONNREFUSED', retryable: true };
    const waiting = (minutes: number, type = 'email.send') =>
      fakeJob(type, {
        orgId: null,
        attempts: 11,
        createdAt: new Date(Date.now() - minutes * 60_000),
      });
    const delayed = () => alertJobs('mail.delayed');
    const alertLines = (errors: { mock: { calls: unknown[][] } }) =>
      errors.mock.calls.filter(
        ([name, fields]) =>
          name === 'ops.alert' && (fields as { kind?: string }).kind === 'mail.delayed',
      );

    it('tells the operators after a quarter of an hour, once an hour, in the log as well', async () => {
      const errors = vi.spyOn(log, 'error');
      expect(await alertOnJobRetry(db, waiting(14), failure)).toBe(false);
      expect(await alertOnJobRetry(db, waiting(60, 'form.deliver'), failure)).toBe(false);
      expect(await delayed()).toHaveLength(0);

      vi.useFakeTimers({ now: new Date('2027-02-01T03:10:00Z'), toFake: ['Date'] });
      // Every mail tries again every five minutes
      for (let i = 0; i < 5; i++)
        expect(await alertOnJobRetry(db, waiting(16 + i), failure)).toBe(i === 0);
      expect(await delayed()).toHaveLength(1);
      expect(alertLines(errors)).toHaveLength(1);
      vi.setSystemTime(new Date('2027-02-01T04:01:00Z'));
      expect(await alertOnJobRetry(db, waiting(70), failure)).toBe(true);
      expect(alertLines(errors)).toHaveLength(2);
      vi.useRealTimers();

      await deliver((await delayed())[0]!);
      const [mail] = await opsMails('ops.mail.delayed');
      expect(mail?.subject).toBe('［運営・障害］メールを送れていません');
      for (const part of ['ECONNREFUSED', 'mail list', 'SMTP_URL'])
        expect(mail?.bodyText).toContain(part);
    });

    it('does not pile up alerts that wait for the same mail service', async () => {
      const kind = `test.${randomUUID().slice(0, 8)}`;
      const alert = { kind, key: 'a', subject: '試験（a）', text: '本文' };
      const raise = async (hour: number, more = {}) => {
        await raiseOpsAlert(db, { ...alert, ...more }, new Date(Date.UTC(2027, 1, 2, hour)));
        const rows = await alertJobs(kind);
        return deliver(rows.find((r) => String(r.payload.at).includes(`T0${hour}:`))!);
      };
      expect(await raise(1)).toEqual({ notified: 1 });
      expect(await raise(2)).toEqual({ notified: 0, waiting: 1 });
      expect(await opsMails(`ops.${kind}`)).toHaveLength(1);
      // Something else is news, and so is the same again after the first one has arrived
      expect(await raise(3, { key: 'b', subject: '試験（b）' })).toEqual({ notified: 1 });
      await withSystem(db, (tx) =>
        tx
          .update(emailOutbox)
          .set({ status: 'sent' })
          .where(eq(emailOutbox.kind, `ops.${kind}`)),
      );
      expect(await raise(4)).toEqual({ notified: 1 });
    });
  });
});
