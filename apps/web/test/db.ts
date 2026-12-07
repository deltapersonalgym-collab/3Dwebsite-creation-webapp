import { inject } from 'vitest';
import { createDb } from '../src/server/db/client';

/** 試験用の独立した接続プール。各試験ファイルの afterAll で close() する。 */
export function testDb() {
  const state = createDb(inject('databaseUrl'), 5);
  return { db: state.db, pool: state.pool, close: () => state.pool.end() };
}
