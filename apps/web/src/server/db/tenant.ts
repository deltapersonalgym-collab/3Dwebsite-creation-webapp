import { sql } from 'drizzle-orm';
import type { Database } from './client';
import { hideQueryValues } from './query-error';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** 失敗した問い合わせのエラーから値を除く（ログ・画面・メールに、個人情報やハッシュを出さない） */
async function transaction<T>(db: Database, fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(fn);
  } catch (err) {
    hideQueryValues(err);
    throw err;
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
  return transaction(db, async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
    return fn(tx);
  });
}

/**
 * 組織をまたぐ処理（認証、所属一覧、ワーカー、公開配信）用。RLS を明示的に解除する。
 * 呼び出し側で対象を必ず絞り込むこと。
 */
export async function withSystem<T>(db: Database, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return transaction(db, async (tx) => {
    await tx.execute(sql`select set_config('app.bypass_rls', 'on', true)`);
    return fn(tx);
  });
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
  const restore = prev.rows[0]?.v === 'on' ? 'on' : 'off';
  await tx.execute(sql`select set_config('app.bypass_rls', 'on', true)`);
  try {
    return await fn();
  } finally {
    await tx.execute(sql`select set_config('app.bypass_rls', ${restore}, true)`);
  }
}

/**
 * 監査履歴の削除を、このトランザクションの間だけ認める（組織の削除・退会で組織ごと消すとき）。
 * 監査履歴は DB のトリガーで追記だけに制限している（マイグレーション 0011）。
 */
export async function allowAuditPurge(tx: Tx): Promise<void> {
  await tx.execute(sql`select set_config('app.audit_purge', 'on', true)`);
}
