import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './client';
import {
  appliedMigrations,
  listMigrations,
  migrationsFolder,
  skippedMigrations,
} from './migrations';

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
