/** Daily: deletes logins, links and counters that no longer have any effect */
import { lt, or, isNotNull, sql } from 'drizzle-orm';
import { deleteOldRateLimits } from '../auth/rate-limit';
import type { Database } from '../db/client';
import { authTokens, loginChallenges } from '../db/schema';
import { enqueueJob } from '../jobs/queue';
import type { JobHandler } from '../jobs/worker';
import { deleteExpiredSessions } from './sessions';

const JOB = 'auth.cleanup';
const DAY = 86_400_000;
/** 03:30 in Japan */
const TIME_OF_DAY = 18.5 * 3_600_000;

export async function cleanUpAuth(db: Database) {
  const tokens = await db
    .delete(authTokens)
    .where(or(lt(authTokens.expiresAt, sql`now()`), isNotNull(authTokens.usedAt)));
  const challenges = await db
    .delete(loginChallenges)
    .where(lt(loginChallenges.expiresAt, sql`now()`));
  return {
    sessions: await deleteExpiredSessions(db),
    links: tokens.rowCount ?? 0,
    challenges: challenges.rowCount ?? 0,
    counters: await deleteOldRateLimits(db),
  };
}

/** One job per day, however many workers start */
export async function scheduleAuthCleanup(db: Database, after = new Date()): Promise<void> {
  let at = Math.floor(after.getTime() / DAY) * DAY + TIME_OF_DAY;
  if (at <= after.getTime()) at += DAY;
  const runAt = new Date(at);
  await enqueueJob(db, {
    type: JOB,
    idempotencyKey: `auth-cleanup:${runAt.toISOString().slice(0, 10)}`,
    runAt,
  });
}

export const authCleanupHandler: JobHandler = {
  type: JOB,
  async run({ db }) {
    // First, so that a failure today does not end the series
    await scheduleAuthCleanup(db);
    return cleanUpAuth(db);
  },
};
