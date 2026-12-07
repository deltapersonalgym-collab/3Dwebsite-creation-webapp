import { sql } from 'drizzle-orm';
import type { Database } from '../db/client';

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

export async function resetRateLimit(db: Database, key: string): Promise<void> {
  await db.execute(sql`delete from rate_limits where key = ${key}`);
}
