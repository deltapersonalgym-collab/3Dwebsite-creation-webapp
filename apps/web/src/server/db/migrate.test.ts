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

  it('組織IDを持つ表はすべて行レベルセキュリティを強制している（新しい表の付け忘れを防ぐ）', async () => {
    const client = new pg.Client({ connectionString: inject('databaseUrl') });
    await client.connect();
    const r = await client.query(`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
         and exists (select 1 from information_schema.columns col
                      where col.table_schema = 'public' and col.table_name = c.relname
                        and col.column_name = 'org_id')
       order by c.relname`);
    await client.end();
    const names = r.rows.map((x) => x.relname);
    expect(names).toEqual(
      expect.arrayContaining(['site_publications', 'site_domains', 'preview_shares', 'ai_runs']),
    );
    // jobs・audit_events はシステム（組織なし）の行も持つため、別の方針（0002）で扱う
    const unprotected = r.rows
      .filter((x) => !(x.relrowsecurity && x.relforcerowsecurity))
      .map((x) => x.relname)
      .filter((n) => !['jobs', 'audit_events'].includes(n));
    expect(unprotected).toEqual([]);
  });
});
