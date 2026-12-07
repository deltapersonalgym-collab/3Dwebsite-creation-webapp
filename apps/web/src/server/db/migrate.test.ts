import { inject, describe, expect, it } from 'vitest';
import pg from 'pg';
import { runMigrations } from './migrate';

describe('runMigrations', () => {
  it('適用済みのDBに再実行しても変更しない（冪等）', async () => {
    const url = inject('databaseUrl');
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const before = await client.query(
      'select count(*)::int as n from drizzle.__drizzle_migrations',
    );
    await runMigrations(url);
    const after = await client.query('select count(*)::int as n from drizzle.__drizzle_migrations');
    await client.end();
    expect(after.rows[0].n).toBe(before.rows[0].n);
    expect(before.rows[0].n).toBeGreaterThan(0);
  });
});
