/** Mail that has not gone out: what waits, what was given up, and sending it again (docs/OPERATIONS.md, chapter 15) */
import { and, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { emailOutbox, formDeliveries, jobs } from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { recordAudit } from '../services/audit';
import { isExpired, MAIL_ATTEMPTS, MAIL_JOB } from './index';

/** The operators hear of mail that has waited this long */
export const STUCK_AFTER_MS = 15 * 60_000;

const itsJob = and(
  eq(jobs.type, MAIL_JOB),
  eq(jobs.idempotencyKey, sql`'email:' || ${emailOutbox.id}::text`),
);

const columns = {
  id: emailOutbox.id,
  status: emailOutbox.status,
  kind: emailOutbox.kind,
  to: emailOutbox.toAddress,
  error: emailOutbox.error,
  refused: emailOutbox.refused,
  since: emailOutbox.createdAt,
  jobId: jobs.id,
  job: jobs.status,
  until: sql<string | null>`${jobs.payload}->>'until'`,
  /** The delivery of a form message names its mail, until the customer sends it again or deletes the message */
  replaced: sql<boolean>`${emailOutbox.kind} in ('form_notify', 'form_document') and not exists (
    select 1 from ${formDeliveries} where ${formDeliveries.outboxId} = ${emailOutbox.id})`,
};

type Row = {
  status: 'pending' | 'sent' | 'failed';
  refused: boolean;
  job: (typeof jobs.$inferSelect)['status'] | null;
  until: string | null;
  replaced: boolean;
};

/**
 * waiting: is tried again by itself. failed: was given up and can be sent again. The others cannot, or should not: the
 * link has run out, the address is not taken, or the mail is not wanted any more
 */
export type MailState = 'waiting' | 'sent' | 'failed' | 'expired' | 'refused' | 'replaced';

function stateOf(row: Row): MailState {
  if (row.status === 'sent') return 'sent';
  // Failed, but not at its end: this is its last attempt
  if (row.status === 'pending' || row.job === 'queued' || row.job === 'running') return 'waiting';
  // Without its job nobody knows how long the link works. Jobs are kept for more than a month
  if (row.replaced || !row.job) return 'replaced';
  if (isExpired(row.until)) return 'expired';
  return row.refused ? 'refused' : 'failed';
}

/** Enough to find the mail that somebody asks about: `t…@example.co.jp` */
const masked = (text: string) => text.replace(/([^\s<>"'(:,;@])[^\s<>"'(:,;@]*@/g, '$1…@');

export interface UnsentMail {
  id: string;
  state: MailState;
  kind: string;
  to: string;
  since: Date;
  /** What the mail service said last. Null: not tried yet */
  error: string | null;
}

/** The newest first */
export async function unsentMail(
  db: Database,
  limit: number,
): Promise<{ waiting: number; failed: number; mails: UnsentMail[] }> {
  return withSystem(db, async (tx) => {
    const unsent = ne(emailOutbox.status, 'sent');
    const counts = await tx
      .select({ status: emailOutbox.status, n: count() })
      .from(emailOutbox)
      .where(unsent)
      .groupBy(emailOutbox.status);
    const of = (status: string) => counts.find((c) => c.status === status)?.n ?? 0;
    const rows = await tx
      .select(columns)
      .from(emailOutbox)
      .leftJoin(jobs, itsJob)
      .where(unsent)
      .orderBy(desc(emailOutbox.createdAt))
      .limit(limit);
    return {
      waiting: of('pending'),
      failed: of('failed'),
      mails: rows.map((r) => ({
        id: r.id,
        state: stateOf(r),
        kind: r.kind,
        to: masked(r.to),
        since: r.since,
        error: r.error && masked(r.error),
      })),
    };
  });
}

/**
 * Puts mail that was given up back in the queue, with all its attempts.
 * @param which An ID, or all. All leaves out the addresses that were refused, because every further attempt harms the
 * reputation of the sender. Who names a single mail knows that the address is right
 * @returns What has become of each mail. Empty: there is none
 */
export async function sendAgain(
  db: Database,
  which: string,
): Promise<Record<string, MailState | 'queued'>> {
  const all = which === 'all';
  if (!all && !/^[0-9a-f-]{36}$/i.test(which)) return {};
  return withSystem(db, async (tx) => {
    const rows = await tx
      .select(columns)
      .from(emailOutbox)
      .leftJoin(jobs, itsJob)
      .where(all ? eq(emailOutbox.status, 'failed') : eq(emailOutbox.id, which))
      .orderBy(emailOutbox.createdAt)
      .for('update', { of: emailOutbox });
    const states = rows.map((r) => ({ ...r, state: stateOf(r) }));
    const again = states.filter((r) => r.state === 'failed' || (!all && r.state === 'refused'));
    if (again.length > 0) {
      await tx
        .update(emailOutbox)
        .set({ status: 'pending', error: null, refused: false })
        .where(
          inArray(
            emailOutbox.id,
            again.map((r) => r.id),
          ),
        );
      await tx
        .update(jobs)
        .set({
          status: 'queued',
          attempts: 0,
          maxAttempts: MAIL_ATTEMPTS,
          runAt: new Date(),
          lastError: null,
          finishedAt: null,
          updatedAt: new Date(),
        })
        .where(
          inArray(
            jobs.id,
            again.map((r) => r.jobId!),
          ),
        );
      await recordAudit(tx, {
        orgId: null,
        actorUserId: null,
        action: 'platform.mail_retry',
        targetType: all ? 'platform' : 'email',
        targetId: all ? null : which,
        data: { via: 'admin-cli', mails: again.length },
      });
    }
    return Object.fromEntries(
      states.map((r) => [r.id, again.some((a) => a.id === r.id) ? 'queued' : r.state]),
    );
  });
}

/** Mail that should have gone out long ago. Null: there is none. Looks only at jobs that are not finished */
export async function stuckMail(tx: Tx): Promise<{ waiting: number; since: Date } | null> {
  const [row] = await tx
    .select({ waiting: count(), since: sql<string | null>`min(${jobs.createdAt})` })
    .from(jobs)
    .where(
      and(
        eq(jobs.type, MAIL_JOB),
        inArray(jobs.status, ['queued', 'running']),
        sql`${jobs.createdAt} < now() - ${STUCK_AFTER_MS} * interval '1 millisecond'`,
      ),
    );
  return row?.since ? { waiting: row.waiting, since: new Date(row.since) } : null;
}
