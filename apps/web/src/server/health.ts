import { sql } from 'drizzle-orm';
import { getConfig } from './config';
import { getDb } from './db/client';
import { getStorage } from './storage';

export type CheckState = 'ok' | 'error';

export interface HealthReport {
  status: 'ok' | 'degraded';
  version: string;
  env: string;
  checks: { database: CheckState; migrations: CheckState; storage: CheckState };
  time: string;
}

async function check(fn: () => Promise<unknown>): Promise<CheckState> {
  try {
    await fn();
    return 'ok';
  } catch {
    return 'error';
  }
}

/** 稼働確認。外部へは状態のみ返し、エラーの詳細（接続先など）は返さない。 */
export async function healthReport(): Promise<HealthReport> {
  const config = getConfig();
  const db = getDb();
  const [database, migrations, storage] = await Promise.all([
    check(() => db.execute(sql`select 1`)),
    check(async () => {
      const r = await db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
      if (!r.rows[0] || Number(r.rows[0].n) < 1) throw new Error('no migrations');
    }),
    check(() => getStorage().check()),
  ]);
  const checks = { database, migrations, storage };
  return {
    status: Object.values(checks).every((c) => c === 'ok') ? 'ok' : 'degraded',
    version: config.APP_VERSION,
    env: config.APP_ENV,
    checks,
    time: new Date().toISOString(),
  };
}
