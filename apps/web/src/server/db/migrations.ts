import { readFileSync } from 'node:fs';
import path from 'node:path';
import type pg from 'pg';

/** マイグレーションの配置先。ビルド済みイメージでは MIGRATIONS_DIR で上書きする。 */
export function migrationsFolder(): string {
  return (
    process.env.MIGRATIONS_DIR ?? path.resolve(/*turbopackIgnore: true*/ process.cwd(), 'drizzle')
  );
}

export interface Migration {
  tag: string;
  when: number;
}

/** The migrations of this version of the app, in the order in which they run */
export function listMigrations(folder: string = migrationsFolder()): Migration[] {
  return JSON.parse(
    readFileSync(path.join(/*turbopackIgnore: true*/ folder, 'meta/_journal.json'), 'utf8'),
  ).entries;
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
