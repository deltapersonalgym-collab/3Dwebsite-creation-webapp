import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { getConfig } from '../config';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

type DbState = { pool: pg.Pool; db: Database };

// 開発時のホットリロードで接続が増えないよう globalThis に保持する。
const globalForDb = globalThis as unknown as { __miraiDb?: DbState };

export function createDb(connectionString: string, max = 10): DbState {
  const pool = new pg.Pool({ connectionString, max });
  pool.on('error', (err) => {
    // アイドル接続のエラーでプロセスを落とさない（次回取得時に再接続）。
    console.error(JSON.stringify({ level: 'error', msg: 'pg pool error', err: err.message }));
  });
  return { pool, db: drizzle(pool, { schema }) };
}

export function getDbState(): DbState {
  if (!globalForDb.__miraiDb) {
    const config = getConfig();
    globalForDb.__miraiDb = createDb(config.DATABASE_URL, config.DATABASE_POOL_MAX);
  }
  return globalForDb.__miraiDb;
}

export function getDb(): Database {
  return getDbState().db;
}

export async function closeDb(): Promise<void> {
  const state = globalForDb.__miraiDb;
  globalForDb.__miraiDb = undefined;
  if (state) await state.pool.end();
}
