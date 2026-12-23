import { sql } from 'drizzle-orm';
import { getConfig } from './config';
import { openSecret, sealSecret } from './crypto/secrets';
import { getDb, type Database } from './db/client';
import { listMigrations } from './db/migrations';
import { platformState } from './db/schema';
import { withSystem } from './db/tenant';
import { getStorage } from './storage';

export type CheckState = 'ok' | 'error';

export interface HealthReport {
  status: 'ok' | 'degraded';
  version: string;
  env: string;
  checks: {
    database: CheckState;
    /** The database has every migration of this version. A newer version may have added more */
    migrations: CheckState;
    storage: CheckState;
    /** 接続ロールが行単位セキュリティを迂回できない（superuser / BYPASSRLS でない）こと */
    tenantIsolation: CheckState;
    /** DB の暗号化した秘密を、今の DATA_ENCRYPTION_KEY で復号できること（復元・配備で鍵を取り違えていない） */
    encryptionKey: CheckState;
  };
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

export const KEY_CHECK = 'encryption_key_check';
export const KEY_CHECK_PLAIN = 'mirai:encryption-key-check:v1';

/**
 * 保存済みの秘密の見本のうち1件でも今の鍵で復号できれば true（見本がなければ true）。
 * 1件だけ壊れた値があっても配備を止めないよう、全件の成功は求めない。
 */
export function keyOpensAny(samples: string[]): boolean {
  if (samples.length === 0) return true;
  return samples.some((v) => {
    try {
      openSecret(v);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * 暗号化の鍵の確認。以降の起動では、保存した決まった文字列を今の鍵で復号できるか確かめる。
 * 確認用の値がまだないとき（この確認を入れた版の初回の起動）は、DB にある秘密を1件復号してから保存する
 * （初回から別の鍵で起動しても、別の鍵を正しいものとして覚えないように）。
 * 別の鍵で起動すると保存済みの秘密（CRM・拡張・検索データの接続）が読めなくなるため、稼働確認で止める。
 */
export async function checkEncryptionKey(db: Database): Promise<void> {
  const [row] = await db
    .select()
    .from(platformState)
    .where(sql`${platformState.key} = ${KEY_CHECK}`);
  if (row) {
    if (openSecret(row.value) !== KEY_CHECK_PLAIN) throw new Error('encryption key mismatch');
    return;
  }
  const existing = await withSystem(db, (tx) =>
    tx.execute<{ v: string }>(sql`
      select v from (
        select webhook_secret_enc as v from site_form_settings where webhook_secret_enc is not null
        union all select refresh_token_enc from site_search_connections where refresh_token_enc is not null
        union all select secret_enc from extensions where secret_enc is not null
        union all select secret_settings_enc from extension_installations where secret_settings_enc is not null
      ) t limit 20`),
  );
  if (!keyOpensAny(existing.rows.map((r) => r.v))) throw new Error('encryption key mismatch');
  await db
    .insert(platformState)
    .values({ key: KEY_CHECK, value: sealSecret(KEY_CHECK_PLAIN) })
    .onConflictDoNothing();
}

/** Outside the image the folder can be missing (`next start` in a build). Then any migration will do */
function neededMigrations(): number[] {
  try {
    return listMigrations().map((m) => m.when);
  } catch {
    return [];
  }
}

/** A check writes to the storage and asks the database, and anybody may call it */
const REMEMBER_MS = 5_000;
let last: { until: number; report: Promise<HealthReport> } | undefined;

/** The state for `/api/health`: one check at a time, and its answer for the next seconds */
export function healthReport(): Promise<HealthReport> {
  if (!last || Date.now() > last.until) {
    const mine = { until: Infinity, report: checkHealth() };
    const done = () => {
      mine.until = Date.now() + REMEMBER_MS;
    };
    mine.report.then(done, done);
    last = mine;
  }
  return last.report;
}

/** 稼働確認。外部へは状態のみ返し、エラーの詳細（接続先など）は返さない。 */
export async function checkHealth(): Promise<HealthReport> {
  const config = getConfig();
  const db = getDb();
  const [database, migrations, storage, tenantIsolation, encryptionKey] = await Promise.all([
    check(() => db.execute(sql`select 1`)),
    check(async () => {
      const { rows } = await db.execute<{ at: string }>(
        sql`select created_at as at from drizzle.__drizzle_migrations`,
      );
      const applied = new Set(rows.map((r) => Number(r.at)));
      if (applied.size === 0 || !neededMigrations().every((when) => applied.has(when)))
        throw new Error('missing migrations');
    }),
    check(() => getStorage().check()),
    check(async () => {
      const r = await db.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
        sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
      );
      const role = r.rows[0];
      if (!role || role.rolsuper || role.rolbypassrls) throw new Error('role bypasses RLS');
    }),
    check(() => checkEncryptionKey(db)),
  ]);
  const checks = { database, migrations, storage, tenantIsolation, encryptionKey };
  return {
    status: Object.values(checks).every((c) => c === 'ok') ? 'ok' : 'degraded',
    version: config.APP_VERSION,
    env: config.APP_ENV,
    checks,
    time: new Date().toISOString(),
  };
}
