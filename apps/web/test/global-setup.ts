import { randomBytes } from 'node:crypto';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { loadEnv } from '../src/server/env-loader';
import { runMigrations } from '../src/server/db/migrate';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

/**
 * 試験ごとに空のDBを作成し、マイグレーションを最初から適用する（空の環境での移行確認を兼ねる）。
 * 終了時に削除する。TEST_KEEP_DB=1 で調査用に残せる。
 */
export default async function setup(project: TestProject) {
  loadEnv();
  const adminUrl =
    process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://mirai:mirai@localhost:5432/postgres';
  const dbName = `mirai_test_${Date.now()}_${randomBytes(3).toString('hex')}`;

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database "${dbName}"`);
  await admin.end();

  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  const databaseUrl = url.toString();
  await runMigrations(databaseUrl);
  project.provide('databaseUrl', databaseUrl);

  return async () => {
    if (process.env.TEST_KEEP_DB === '1') return;
    const c = new pg.Client({ connectionString: adminUrl });
    await c.connect();
    await c.query(`drop database if exists "${dbName}" with (force)`);
    await c.end();
  };
}
