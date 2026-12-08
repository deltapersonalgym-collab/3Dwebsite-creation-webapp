import { sql } from 'drizzle-orm';
import type { Database } from './client';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * 組織スコープのトランザクション。RLS により、この組織の行だけが見える・書ける。
 * 組織データを扱う処理は必ずこの中で行い、クエリにも org_id 条件を付ける（二重の防御）。
 */
export async function withOrg<T>(
  db: Database,
  orgId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
    return fn(tx);
  });
}

/**
 * 組織をまたぐ処理（認証、所属一覧、ワーカー、公開配信）用。RLS を明示的に解除する。
 * 呼び出し側で対象を必ず絞り込むこと。
 */
export async function withSystem<T>(db: Database, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.bypass_rls', 'on', true)`);
    return fn(tx);
  });
}

/**
 * 組織スコープのトランザクションの中で、一部の処理だけ組織をまたいで行う（同じトランザクションで確定させるため）。
 * 例：独自ドメインの所有確認で、同じホスト名を配信していた他の組織の登録を手放させる。
 */
export async function asSystemWithin<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  await tx.execute(sql`select set_config('app.bypass_rls', 'on', true)`);
  try {
    return await fn();
  } finally {
    await tx.execute(sql`select set_config('app.bypass_rls', 'off', true)`);
  }
}
