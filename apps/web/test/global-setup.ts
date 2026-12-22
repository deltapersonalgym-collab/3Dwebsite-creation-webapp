import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { loadEnv } from '../src/server/env-loader';
import { runMigrations } from '../src/server/db/migrate';
import { dropDatabase } from './drop-database';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The app's connection. Through PgBouncer when TEST_DATABASE_POOL_URL is set */
    databaseUrl: string;
    /** Always a direct connection: migrations, fault injection, checks on the server itself */
    databaseDirectUrl: string;
    siteRuntimeDir: string;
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
  await runMigrations(url.toString());
  project.provide('databaseDirectUrl', url.toString());
  project.provide('databaseUrl', url.toString());

  // 公開ビルドの試験用に、公開版の実行ファイルを作る（本番と同じスクリプト）
  const runtimeDir = path.join(os.tmpdir(), `mirai-test-runtime-${dbName}`);
  execFileSync(process.execPath, ['scripts/build-site-runtime.mjs', runtimeDir], {
    stdio: 'pipe',
  });
  project.provide('siteRuntimeDir', runtimeDir);

  return async () => {
    rmSync(runtimeDir, { recursive: true, force: true });
    if (process.env.TEST_KEEP_DB === '1') return;
    await dropDatabase(adminUrl, dbName);
  };
}
