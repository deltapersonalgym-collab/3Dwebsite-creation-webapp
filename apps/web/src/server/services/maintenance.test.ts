import { randomUUID } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner, uniqueEmail } from '../../../test/factories';
import {
  aiRuns,
  authTokens,
  emailOutbox,
  formDeliveries,
  formSubmissions,
  jobs,
  previewShareCodes,
  previewShares,
  rateLimits,
  sessions,
  sitePublications,
} from '../db/schema';
import { withSystem } from '../db/tenant';
import { allHandlers } from '../jobs/handlers';
import { enqueueJob } from '../jobs/queue';
import { listSubmissions } from './forms';
import { cleanUp, DELETE_FINISHED_JOBS, MAINTENANCE_JOB, scheduleMaintenance } from './maintenance';
import { createSite, getDraft } from './sites';

const { db, close } = testDb();
afterAll(close);

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const RETENTION = { jobDays: 90, emailDays: 90 };

async function remaining(table: typeof jobs | typeof sessions | typeof emailOutbox, ids: string[]) {
  const rows = await db.select({ id: table.id }).from(table).where(inArray(table.id, ids));
  return ids.map((id) => rows.some((r) => r.id === id));
}

async function finishedJob(values: Partial<typeof jobs.$inferInsert> = {}): Promise<string> {
  const [job] = await db
    .insert(jobs)
    .values({ type: 'email.send', status: 'succeeded', finishedAt: ago(100), ...values })
    .returning({ id: jobs.id });
  return job!.id;
}

async function mail(values: Partial<typeof emailOutbox.$inferInsert>): Promise<string> {
  const [row] = await db
    .insert(emailOutbox)
    .values({ toAddress: uniqueEmail(), subject: '-', bodyText: '-', kind: 'test', ...values })
    .returning({ id: emailOutbox.id });
  return row!.id;
}

describe('daily cleanup', () => {
  it('removes expired sessions, tokens, counters and share codes, and keeps the valid ones', async () => {
    const { user, ctx } = await createOwner(db);
    const { site } = await createSite(ctx, { name: '掃除' });
    const hash = () => randomUUID();
    const session = async (expiresAt: Date) =>
      (
        await db
          .insert(sessions)
          .values({ userId: user.id, tokenHash: hash(), expiresAt })
          .returning()
      )[0]!.id;
    const token = async (expiresAt: Date) =>
      (
        await db
          .insert(authTokens)
          .values({ userId: user.id, kind: 'password_reset', tokenHash: hash(), expiresAt })
          .returning()
      )[0]!.id;
    const counter = async (windowStart: Date) => {
      const key = `cleanup-${randomUUID()}`;
      await db.insert(rateLimits).values({ key, windowStart, count: 1 });
      return key;
    };
    const [expiredSession, liveSession] = [await session(ago(0.01)), await session(ago(-1))];
    const [oldToken, recentToken] = [await token(ago(8)), await token(ago(1))];
    const [oldCounter, dailyCounter] = [await counter(ago(3)), await counter(ago(0.9))];
    const [oldCode, recentCode] = await withSystem(db, async (tx) => {
      const [share] = await tx
        .insert(previewShares)
        .values({
          orgId: ctx.orgId,
          siteId: site.id,
          label: '-',
          allowedEmails: [],
          token: hash(),
          expiresAt: ago(-1),
        })
        .returning();
      const codes = await tx
        .insert(previewShareCodes)
        .values(
          [ago(2), ago(0.1)].map((expiresAt) => ({
            shareId: share!.id,
            orgId: ctx.orgId,
            email: 'guest@example.test',
            codeHash: hash(),
            expiresAt,
          })),
        )
        .returning();
      return codes.map((c) => c.id);
    });

    const result = await cleanUp(db, RETENTION);

    expect(result.sessions).toBeGreaterThanOrEqual(1);
    expect(await remaining(sessions, [expiredSession, liveSession])).toEqual([false, true]);
    const tokens = await db.select().from(authTokens).where(eq(authTokens.userId, user.id));
    expect(tokens.map((t) => t.id)).toContain(recentToken);
    expect(tokens.map((t) => t.id)).not.toContain(oldToken);
    const counters = await db
      .select()
      .from(rateLimits)
      .where(inArray(rateLimits.key, [oldCounter, dailyCounter]));
    expect(counters.map((c) => c.key)).toEqual([dailyCounter]);
    const codes = await withSystem(db, (tx) =>
      tx
        .select()
        .from(previewShareCodes)
        .where(inArray(previewShareCodes.id, [oldCode!, recentCode!])),
    );
    expect(codes.map((c) => c.id)).toEqual([recentCode]);
  });

  it('removes finished jobs after the retention period, but never waiting ones or notices', async () => {
    const old = await finishedJob();
    const failed = await finishedJob({ status: 'failed' });
    const recent = await finishedJob({ finishedAt: ago(80) });
    const waiting = await finishedJob({
      status: 'queued',
      finishedAt: null,
      runAt: ago(-1000),
      createdAt: ago(100),
    });
    const notice = await finishedJob({
      type: 'billing.notice',
      idempotencyKey: `grace:${randomUUID()}`,
    });
    const unknown = await finishedJob({ type: 'some.future.type' });
    await cleanUp(db, RETENTION);
    expect(await remaining(jobs, [old, failed, recent, waiting, notice, unknown])).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
    ]);
    await db.delete(jobs).where(inArray(jobs.id, [recent, waiting, notice, unknown]));
  });

  it('keeps jobs that an open run, publication or failed delivery still needs', async () => {
    const { ctx } = await createOwner(db);
    const { site } = await createSite(ctx, { name: '掃除' });
    const { revision } = await getDraft(ctx, site.id);
    const scope = { orgId: ctx.orgId, siteId: site.id };
    const [run, doneRun, publication, delivery, sentDelivery, bouncedDelivery] = await Promise.all(
      Array.from({ length: 6 }, () => finishedJob()),
    );
    const bounced = await mail({ status: 'failed', createdAt: ago(100) });
    await withSystem(db, async (tx) => {
      const base = {
        ...scope,
        instruction: '-',
        kind: 'edit' as const,
        requestedRevisionId: revision.id,
      };
      await tx.insert(aiRuns).values([
        { ...base, requestId: 'a', jobId: run, status: 'running' },
        { ...base, requestId: 'b', jobId: doneRun, status: 'succeeded' },
      ]);
      await tx.insert(sitePublications).values({
        ...scope,
        number: 1,
        kind: 'publish',
        status: 'building',
        revisionId: revision.id,
        revisionNumber: 1,
        requestId: 'a',
        jobId: publication,
      });
      const [submission] = await tx
        .insert(formSubmissions)
        .values({
          ...scope,
          sectionId: 's',
          pageSlug: '',
          formHeading: '-',
          purpose: 'inquiry',
          fields: [],
          dedupeKey: '-',
        })
        .returning();
      const to = { ...scope, submissionId: submission!.id };
      await tx.insert(formDeliveries).values([
        { ...to, channel: 'document_email', target: 'a', status: 'failed', jobId: delivery },
        { ...to, channel: 'document_email', target: 'b', status: 'sent', jobId: sentDelivery },
        {
          ...to,
          channel: 'document_email',
          target: 'c',
          status: 'sent',
          jobId: bouncedDelivery,
          outboxId: bounced,
        },
      ]);
    });
    await cleanUp(db, RETENTION);
    expect(
      await remaining(jobs, [
        run!,
        doneRun!,
        publication!,
        delivery!,
        sentDelivery!,
        bouncedDelivery!,
      ]),
    ).toEqual([true, false, true, true, false, true]);
    expect(await remaining(emailOutbox, [bounced])).toEqual([true]);
  });

  it('removes sent mail after the retention period, and the form inbox still shows it as sent', async () => {
    const { ctx } = await createOwner(db);
    const { site } = await createSite(ctx, { name: '掃除' });
    const old = await mail({ status: 'sent', createdAt: ago(100), sentAt: ago(100) });
    const recent = await mail({ status: 'sent', createdAt: ago(80), sentAt: ago(80) });
    const unsent = await mail({ status: 'pending', createdAt: ago(100) });
    const failed = await mail({ status: 'failed', createdAt: ago(100) });
    await withSystem(db, async (tx) => {
      const scope = { orgId: ctx.orgId, siteId: site.id };
      const [submission] = await tx
        .insert(formSubmissions)
        .values({
          ...scope,
          sectionId: 's',
          pageSlug: '',
          formHeading: '-',
          purpose: 'inquiry',
          fields: [],
          dedupeKey: '-',
        })
        .returning();
      await tx.insert(formDeliveries).values({
        ...scope,
        submissionId: submission!.id,
        channel: 'notify_email',
        target: 'a@example.test',
        status: 'sent',
        outboxId: old,
      });
    });
    await cleanUp(db, RETENTION);
    expect(await remaining(emailOutbox, [old, recent, unsent, failed])).toEqual([
      false,
      true,
      true,
      false,
    ]);
    const { submissions } = await listSubmissions(ctx, site.id);
    expect(submissions[0]!.deliveries).toMatchObject([
      { status: 'sent', mail: null, canRetry: false },
    ]);
  });

  it('deletes more rows than fit into one batch, and nothing when the period is 0', async () => {
    const { user } = await createOwner(db);
    await db.execute(sql`
      insert into sessions (user_id, token_hash, expires_at)
      select ${user.id}::uuid, 'cleanup-' || gen_random_uuid(), now() - interval '1 day' from generate_series(1, 5001)`);
    const old = await finishedJob();
    const sent = await mail({ status: 'sent', createdAt: ago(1000), sentAt: ago(1000) });
    const result = await cleanUp(db, { jobDays: 0, emailDays: 0 });
    expect(result.sessions).toBeGreaterThanOrEqual(5001);
    expect(result).not.toHaveProperty('jobs');
    expect(await remaining(jobs, [old])).toEqual([true]);
    expect(await remaining(emailOutbox, [sent])).toEqual([true]);
  });

  it('stops between two batches when the job is cancelled', async () => {
    const controller = new AbortController();
    controller.abort(new Error('stop'));
    await expect(cleanUp(db, RETENTION, controller.signal)).rejects.toThrow('stop');
  });

  it('is planned once a day at 3:43 in Japan, whoever asks', async () => {
    const at = (iso: string) => scheduleMaintenance(db, new Date(iso));
    const first = await at('2031-03-05T03:00:00+09:00');
    expect(first.runAt.toISOString()).toBe(new Date('2031-03-05T03:43:00+09:00').toISOString());
    expect((await at('2031-03-05T03:42:59+09:00')).id).toBe(first.id);
    const next = await at('2031-03-05T03:43:00+09:00');
    expect(next.runAt.toISOString()).toBe(new Date('2031-03-06T03:43:00+09:00').toISOString());
    await db.delete(jobs).where(inArray(jobs.id, [first.id, next.id]));
  });

  it('plans the next day first, so that a failure does not end the series', async () => {
    const handler = allHandlers().find((h) => h.type === MAINTENANCE_JOB)!;
    const { job } = await enqueueJob(db, { type: MAINTENANCE_JOB });
    const cancelled = AbortSignal.abort(new Error('stop'));
    await expect(handler.run({ db, job, signal: cancelled })).rejects.toThrow('stop');
    const planned = await db.select().from(jobs).where(eq(jobs.type, MAINTENANCE_JOB));
    expect(planned.filter((j) => j.idempotencyKey?.startsWith('maintenance:'))).toHaveLength(1);
    await db.delete(jobs).where(eq(jobs.type, MAINTENANCE_JOB));
  });

  it('has a decision for every type of job', () => {
    expect(Object.keys(DELETE_FINISHED_JOBS).sort()).toEqual(
      allHandlers()
        .map((h) => h.type)
        .sort(),
    );
  });
});
