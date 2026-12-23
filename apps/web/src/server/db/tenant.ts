import { sql, type SQL } from 'drizzle-orm';
import type { PgTransactionConfig } from 'drizzle-orm/pg-core';
import { log } from '../log';
import type { Database } from './client';
import { databaseErrorCode, isConnectionFailure, isDatabaseUnavailable } from './errors';
import type { ResilientPool } from './pool';
import { hideQueryValues } from './query-error';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Starting a transaction is tried this often when the connection turns out to be dead */
const START_ATTEMPTS = 3;

/**
 * Run `fn` in a transaction that begins with `scope` (the tenant context) and the time limits of
 * the process. All of them are transaction-local: behind a transaction pooler the next transaction
 * may run on another server connection, so nothing may be left on the session.
 */
async function inTransaction<T>(
  db: Database,
  scope: SQL,
  fn: (tx: Tx) => Promise<T>,
  config?: PgTransactionConfig,
): Promise<T> {
  // Not instanceof: Next.js can load pool.ts more than once in the same process. Undefined when
  // `db` is itself a transaction; then a lost connection ends the outer one and cannot be retried
  const limits = (db as { $client?: Partial<ResilientPool> }).$client?.transactionSettings;
  const settings = [scope];
  for (const [name, value] of Object.entries(limits ?? {}))
    settings.push(sql`set_config(${name}, ${value}, true)`);
  const context = sql`select ${sql.join(settings, sql`, `)}`;

  for (let attempt = 1; ; attempt++) {
    let entered = false;
    try {
      return await db.transaction(async (tx) => {
        await tx.execute(context);
        entered = true;
        return fn(tx);
      }, config);
    } catch (err) {
      // Until `fn` runs, only BEGIN and the settings were sent, so starting over repeats nothing.
      // From then on the transaction may even have been committed: the caller has to decide.
      const retry =
        limits !== undefined &&
        !entered &&
        attempt < START_ATTEMPTS &&
        isConnectionFailure(err) &&
        !isDatabaseUnavailable(err);
      if (!retry) {
        // The error goes on to logs, records of jobs, screens and mails
        hideQueryValues(err);
        throw err;
      }
      log.warn('db.transaction_restarted', { attempt, code: databaseErrorCode(err) });
    }
  }
}

/**
 * 組織スコープのトランザクション。RLS により、この組織の行だけが見える・書ける。
 * 組織データを扱う処理は必ずこの中で行い、クエリにも org_id 条件を付ける（二重の防御）。
 */
export async function withOrg<T>(
  db: Database,
  orgId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return inTransaction(db, sql`set_config('app.org_id', ${orgId}, true)`, fn);
}

/**
 * 組織をまたぐ処理（認証、所属一覧、ワーカー、公開配信）用。RLS を明示的に解除する。
 * 呼び出し側で対象を必ず絞り込むこと。
 */
export async function withSystem<T>(
  db: Database,
  fn: (tx: Tx) => Promise<T>,
  config?: PgTransactionConfig,
): Promise<T> {
  return inTransaction(db, sql`set_config('app.bypass_rls', 'on', true)`, fn, config);
}

/**
 * 組織スコープのトランザクションの中で、一部の処理だけ組織をまたいで行う（同じトランザクションで確定させるため）。
 * 例：独自ドメインの所有確認で、同じホスト名を配信していた他の組織の登録を手放させる。
 */
export async function asSystemWithin<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  // 呼び出し前の値に戻す（system のトランザクションの中で呼ばれても、以降の処理の読み取りを狭めない）
  const prev = await tx.execute<{ v: string | null }>(
    sql`select current_setting('app.bypass_rls', true) as v`,
  );
  const before = prev.rows[0]?.v === 'on' ? 'on' : 'off';
  const restore = () => tx.execute(sql`select set_config('app.bypass_rls', ${before}, true)`);
  await tx.execute(sql`select set_config('app.bypass_rls', 'on', true)`);
  let result: T;
  try {
    result = await fn();
  } catch (err) {
    // After an error of the database the transaction takes no statement any more. The rollback restores the setting
    // then, and the caller has to learn what went wrong first
    await restore().catch(() => undefined);
    throw err;
  }
  await restore();
  return result;
}

/**
 * 監査履歴の削除を、このトランザクションの間だけ認める（組織の削除・退会で組織ごと消すとき）。
 * 監査履歴は DB のトリガーで追記だけに制限している（マイグレーション 0011）。
 */
export async function allowAuditPurge(tx: Tx): Promise<void> {
  await tx.execute(sql`select set_config('app.audit_purge', 'on', true)`);
}
