/**
 * Daily cleanup of records that nobody can use any more: expired sessions, tokens and codes, old
 * rate limit counters, finished jobs, sent mail and the kept copies of files that were deleted a
 * month ago. Without it they would grow forever. What customers created is not touched here
 * (docs/OPERATIONS.md, chapter 14, lists every period).
 */
import { sql, type SQL } from 'drizzle-orm';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import type { Tx } from '../db/tenant';
import { withSystem } from '../db/tenant';
import { CERT_REMOVE_JOB } from '../domains/cert-removal';
import { EXTENSION_DELIVER_JOB } from '../extensions/events';
import { FORM_DELIVER_JOB } from '../forms/queue';
import { enqueueJob } from '../jobs/queue';
import type { JobHandler } from '../jobs/worker';
import { log } from '../log';
import { OPS_ALERT_JOB } from '../ops/alerts';
import { getStorage, type ObjectStorage } from '../storage';
import { STORAGE_DELETE_JOB } from '../storage/deletion';
import { DELETED_FILES_DAYS } from '../storage/history';
import { AI_RUN_JOB } from './ai';
import {
  BILLING_EVENT_JOB,
  BILLING_NOTICE_JOB,
  BILLING_PURGE_JOB,
  BILLING_RECONCILE_JOB,
} from './billing';
import { CERT_JOB } from './domains';
import { ORG_DELETE_JOB, ORG_EXPORT_EXPIRE_JOB, ORG_EXPORT_JOB } from './org-data';
import { PUBLISH_JOB } from './publications';
import { SALES_PURGE_JOB } from './sales';
import { SEARCH_SYNC_JOB } from './search-console';
import { endedLogins } from './sessions';

export const MAINTENANCE_JOB = 'system.maintenance';

/**
 * Whether finished jobs of a type may be deleted. A finished job also blocks a second job with the
 * same idempotency key, so a type is only `true` when its keys never come back after the retention
 * period. A type that is missing here is kept (a test asks for a decision).
 */
export const DELETE_FINISHED_JOBS: Readonly<Record<string, boolean>> = {
  'system.ping': true,
  'email.send': true,
  [MAINTENANCE_JOB]: true,
  [AI_RUN_JOB]: true,
  [PUBLISH_JOB]: true,
  [CERT_JOB]: true,
  [CERT_REMOVE_JOB]: true,
  [FORM_DELIVER_JOB]: true,
  [SEARCH_SYNC_JOB]: true,
  [EXTENSION_DELIVER_JOB]: true,
  [BILLING_EVENT_JOB]: true,
  [BILLING_RECONCILE_JOB]: true,
  [ORG_EXPORT_JOB]: true,
  [ORG_EXPORT_EXPIRE_JOB]: true,
  [STORAGE_DELETE_JOB]: true,
  [OPS_ALERT_JOB]: true,
  // The key is the ID of the inquiry that the job has deleted
  [SALES_PURGE_JOB]: true,
  // The keys name a state that can last longer than the retention period (unpaid since, contract
  // ended on). Deleting the job would send the same notice again
  [BILLING_NOTICE_JOB]: false,
  [BILLING_PURGE_JOB]: false,
  [ORG_DELETE_JOB]: false,
};

/** Rows per transaction: small enough that locks and the write-ahead log stay short */
const BATCH = 5_000;

const days = (n: number) => sql`${n} * interval '1 day'`;

/** One entry per table. `rows` selects the ids that can go; the batch limit is added to it */
function cleanups(retention: { jobDays: number; emailDays: number }) {
  const list: { name: string; table: SQL; key: SQL; rows: SQL }[] = [
    {
      name: 'sessions',
      table: sql`sessions`,
      key: sql`id`,
      rows: endedLogins(),
    },
    {
      // Entered the password, but never the code
      name: 'loginChallenges',
      table: sql`login_challenges`,
      key: sql`token_hash`,
      rows: sql`expires_at < now()`,
    },
    {
      name: 'authTokens',
      table: sql`auth_tokens`,
      key: sql`id`,
      rows: sql`used_at is not null or expires_at < now() - ${days(7)}`,
    },
    {
      // The longest window is one day
      name: 'rateLimits',
      table: sql`rate_limits`,
      key: sql`key`,
      rows: sql`window_start < now() - ${days(2)}`,
    },
    {
      name: 'shareCodes',
      table: sql`preview_share_codes`,
      key: sql`id`,
      rows: sql`expires_at < now() - ${days(1)}`,
    },
  ];
  if (retention.jobDays > 0) {
    const types = Object.keys(DELETE_FINISHED_JOBS).filter((t) => DELETE_FINISHED_JOBS[t]);
    list.push({
      name: 'jobs',
      table: sql`jobs`,
      key: sql`id`,
      // Jobs that something still looks at stay: a run or publication that never got its result is
      // closed through its job, and sending a document again reads the address of the site from it.
      // NOT IN, not NOT EXISTS: the list is read once per batch. As a join, PostgreSQL expects few
      // rows (it cannot see through row level security) and looks up every delivery one by one
      rows: sql`status in ('succeeded', 'failed', 'cancelled')
        and finished_at < now() - ${days(retention.jobDays)}
        and type in (${sql.join(
          types.map((t) => sql`${t}`),
          sql`, `,
        )})
        and id not in (
          select job_id from ai_runs
           where job_id is not null and status in ('queued', 'running')
          union all
          select job_id from site_publications
           where job_id is not null and status in ('queued', 'building')
          union all
          select d.job_id from form_deliveries d left join email_outbox m on m.id = d.outbox_id
           where d.job_id is not null and d.channel = 'document_email'
             and (d.status not in ('sent', 'skipped') or m.status <> 'sent'))`,
    });
  }
  if (retention.emailDays > 0) {
    const old = sql`created_at < now() - ${days(retention.emailDays)}`;
    list.push(
      {
        name: 'sentEmails',
        table: sql`email_outbox`,
        key: sql`id`,
        rows: sql`status = 'sent' and ${old}`,
      },
      {
        // A delivery without its mail counts as sent, so mail that failed stays as long as the
        // delivery does: the form inbox shows the failure and offers to send it again
        name: 'failedEmails',
        table: sql`email_outbox`,
        key: sql`id`,
        rows: sql`status = 'failed' and ${old}
          and not exists (select 1 from form_deliveries d where d.outbox_id = email_outbox.id)`,
      },
    );
  }
  return list;
}

export type CleanupResult = Record<string, number>;

/** Delete everything that is due. Safe to stop at any time and to run twice at once */
export async function cleanUp(
  db: Database,
  retention: { jobDays: number; emailDays: number },
  signal?: AbortSignal,
): Promise<CleanupResult> {
  const result: CleanupResult = {};
  for (const { name, table, key, rows } of cleanups(retention)) {
    result[name] = 0;
    for (;;) {
      signal?.throwIfAborted();
      const r = await withSystem(db, (tx) =>
        tx.execute(sql`
          delete from ${table} where ${key} in (
            select ${key} from ${table} where ${rows} limit ${BATCH} for update skip locked)`),
      );
      const deleted = r.rowCount ?? 0;
      result[name] += deleted;
      if (deleted < BATCH) break;
    }
  }
  return result;
}

/** Copies that the store keeps of deleted and replaced files. null: it does not keep any */
export async function forgetFiles(
  storage: ObjectStorage = getStorage(),
  signal?: AbortSignal,
): Promise<number | null> {
  if (!(await storage.history?.isKept())) return null;
  return storage.history!.forget(new Date(Date.now() - DELETED_FILES_DAYS * 86_400_000), signal);
}

/** 3:43 in the morning in Japan, before the reconciliation of the contracts at 4:17 */
function maintenanceSlot(base: Date): { day: string; runAt: Date } {
  const day = new Date(base.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  return { day, runAt: new Date(`${day}T03:43:00+09:00`) };
}

/** Plan the next run after `after`. There is one job per day, however many workers ask for it */
export async function scheduleMaintenance(db: Database | Tx, after = new Date()) {
  let slot = maintenanceSlot(after);
  if (slot.runAt <= after) slot = maintenanceSlot(new Date(after.getTime() + 86_400_000));
  const { job } = await enqueueJob(db, {
    type: MAINTENANCE_JOB,
    payload: { day: slot.day },
    idempotencyKey: `maintenance:${slot.day}`,
    runAt: slot.runAt,
    maxAttempts: 3,
    timeoutMs: 30 * 60_000,
  });
  return job;
}

export const maintenanceHandler: JobHandler = {
  type: MAINTENANCE_JOB,
  async run({ db, signal }) {
    // First, so that a failure today does not end the series
    await scheduleMaintenance(db, new Date(Date.now() + 60_000));
    const config = getConfig();
    const deleted = await cleanUp(
      db,
      { jobDays: config.JOB_RETENTION_DAYS, emailDays: config.EMAIL_RETENTION_DAYS },
      signal,
    );
    const fileVersions = await forgetFiles(getStorage(), signal);
    if (fileVersions !== null) deleted.fileVersions = fileVersions;
    log.info('maintenance.done', deleted);
    return { deleted };
  },
};
