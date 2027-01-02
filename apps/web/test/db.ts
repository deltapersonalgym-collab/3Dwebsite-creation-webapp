import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { inject } from 'vitest';
import { createDb } from '../src/server/db/client';
import { runMigrations } from '../src/server/db/migrate';
import { dropDatabase } from './drop-database';
import { pooled } from './pooled';

/** 試験用の独立した接続プール。各試験ファイルの afterAll で close() する。 */
export function testDb() {
  const state = createDb(inject('databaseUrl'), 5);
  return { db: state.db, pool: state.pool, close: () => state.pool.end() };
}

/** A database of its own, for tests of what acts on everything in it. In the shared one, other test files would notice */
export async function ownDb() {
  const adminUrl =
    process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://mirai:mirai@localhost:5432/postgres';
  const name = `mirai_test_own_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database "${name}"`);
  await admin.end();
  const url = Object.assign(new URL(adminUrl), { pathname: `/${name}` }).toString();
  await runMigrations(url);
  const { db, pool } = createDb(pooled(url), 5);
  return {
    db,
    close: async () => {
      await pool.end();
      await dropDatabase(adminUrl, name);
    },
  };
}
