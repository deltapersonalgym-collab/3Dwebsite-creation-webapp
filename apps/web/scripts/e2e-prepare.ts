// E2E 用のDBを空から作り直し、マイグレーションを適用する。
import pg from 'pg';
import { loadEnv } from '../src/server/env-loader';
import { runMigrations } from '../src/server/db/migrate';
import { dropDatabase } from '../test/drop-database';

loadEnv();
const target = process.env.E2E_DATABASE_URL ?? 'postgres://mirai:mirai@localhost:5432/mirai_e2e';
const admin =
  process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://mirai:mirai@localhost:5432/postgres';
const dbName = new URL(target).pathname.slice(1);
if (!/^mirai_e2e[a-z0-9_]*$/.test(dbName))
  throw new Error(`E2E用以外のDB名は使えません: ${dbName}`);

await dropDatabase(admin, dbName);
const c = new pg.Client({ connectionString: admin });
await c.connect();
await c.query(`create database "${dbName}"`);
await c.end();
await runMigrations(target);
console.log(`E2E database ready: ${dbName}`);
