import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './client';

/** マイグレーションの配置先。ビルド済みイメージでは MIGRATIONS_DIR で上書きする。 */
export function migrationsFolder(): string {
  return process.env.MIGRATIONS_DIR ?? path.resolve(process.cwd(), 'drizzle');
}

/** `connectionString` must be a direct connection (directDatabaseUrl), not a transaction pooler */
export async function runMigrations(
  connectionString: string,
  folder: string = migrationsFolder(),
): Promise<void> {
  const { db, pool } = createDb(connectionString, { max: 1, profile: 'migrate' });
  try {
    await migrate(db, { migrationsFolder: folder });
  } finally {
    await pool.end();
  }
}
