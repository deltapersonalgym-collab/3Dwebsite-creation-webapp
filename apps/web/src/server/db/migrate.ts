import { readFileSync } from 'node:fs';
import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type pg from 'pg';
import { createDb } from './client';

/** マイグレーションの配置先。ビルド済みイメージでは MIGRATIONS_DIR で上書きする。 */
export function migrationsFolder(): string {
  return process.env.MIGRATIONS_DIR ?? path.resolve(process.cwd(), 'drizzle');
}

export interface Migration {
  tag: string;
  when: number;
}

/** The migrations of this version of the app, in the order in which they run */
export function listMigrations(folder: string = migrationsFolder()): Migration[] {
  return JSON.parse(readFileSync(path.join(folder, 'meta/_journal.json'), 'utf8')).entries;
}

/** The dates of the migrations that this database has */
export async function appliedMigrations(client: Pick<pg.ClientBase, 'query'>): Promise<number[]> {
  const found = await client.query(`select to_regclass('drizzle.__drizzle_migrations') as t`);
  if (!found.rows[0].t) return [];
  const { rows } = await client.query('select created_at from drizzle.__drizzle_migrations');
  return rows.map((r) => Number(r.created_at));
}

/**
 * Drizzle runs what is newer than the last migration it ran, and nothing else. After a merge of two
 * branches a migration can be older than one that a database already has. It would never run there,
 * and drizzle would not say so.
 */
export function skippedMigrations(known: Migration[], applied: number[]): Migration[] {
  const last = Math.max(0, ...applied);
  return known.filter((m) => m.when <= last && !applied.includes(m.when));
}

/** `connectionString` must be a direct connection (directDatabaseUrl), not a transaction pooler */
export async function runMigrations(
  connectionString: string,
  folder: string = migrationsFolder(),
): Promise<void> {
  const { db, pool } = createDb(connectionString, { max: 1, profile: 'migrate' });
  try {
    const skipped = skippedMigrations(listMigrations(folder), await appliedMigrations(pool));
    if (skipped.length > 0)
      throw new Error(
        `飛ばされるマイグレーションがあるため、何も実行せずに中止しました：${skipped.map((m) => m.tag).join('、')}。` +
          '日時のもっと新しいものが、先に実行されています。drizzle/meta/_journal.json の when を、最後のものより新しい値に直してください',
      );
    await migrate(db, { migrationsFolder: folder });
  } finally {
    await pool.end();
  }
}
