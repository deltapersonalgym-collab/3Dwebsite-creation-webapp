import { lt, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { rateLimits } from '../db/schema';
import type { Tx } from '../db/tenant';
import { tooManyRequests } from '../errors';

/**
 * 固定時間窓の回数制限。上限を超えたら false。
 * 1文の upsert で数えるため、複数インスタンスでも正しく数えられる。
 */
export async function consumeRateLimit(
  db: Database,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const r = await db.execute<{ count: number; window_start: Date }>(sql`
    insert into rate_limits (key, window_start, count) values (${key}, now(), 1)
    on conflict (key) do update set
      count = case when rate_limits.window_start < now() - (${windowSeconds} * interval '1 second') then 1 else rate_limits.count + 1 end,
      window_start = case when rate_limits.window_start < now() - (${windowSeconds} * interval '1 second') then now() else rate_limits.window_start end
    returning count, window_start
  `);
  const row = r.rows[0]!;
  const count = Number(row.count);
  const elapsed = (Date.now() - new Date(row.window_start).getTime()) / 1000;
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds: Math.max(1, Math.ceil(windowSeconds - elapsed)),
  };
}

export async function resetRateLimit(db: Database | Tx, key: string): Promise<void> {
  await db.execute(sql`delete from rate_limits where key = ${key}`);
}

export interface FailureLimit {
  key: string;
  limit: number;
  windowSeconds: number;
}

/**
 * Lets something secret be tried while the wrong attempts stay within all limits. An attempt is counted before it is
 * made, so that many at once cannot slip past, and taken back when it was right. `attempt` returns null for "wrong".
 */
export async function limitFailures<T>(
  db: Database,
  limits: FailureLimit[],
  attempt: () => Promise<T | null>,
  o: {
    refuse?: (retryAfterSeconds: number) => Error;
    /** Called when a wrong attempt was the last one allowed */
    onExhausted?: () => Promise<void>;
  } = {},
): Promise<T | null> {
  let last = false;
  for (const l of limits) {
    const r = await consumeRateLimit(db, l.key, l.limit, l.windowSeconds);
    if (!r.allowed) throw (o.refuse ?? tooManyRequests)(r.retryAfterSeconds);
    last ||= r.remaining === 0;
  }
  const result = await attempt();
  if (result !== null)
    for (const l of limits)
      await db.execute(
        sql`update rate_limits set count = greatest(count - 1, 0) where key = ${l.key}`,
      );
  else if (last) await o.onExhausted?.();
  return result;
}

/** No limit counts for longer than a day (daily cleanup) */
export async function deleteOldRateLimits(db: Database | Tx): Promise<number> {
  const r = await db
    .delete(rateLimits)
    .where(lt(rateLimits.windowStart, sql`now() - interval '2 days'`));
  return r.rowCount ?? 0;
}
