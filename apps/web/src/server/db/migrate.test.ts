import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inject, describe, expect, it } from 'vitest';
import pg from 'pg';
import { dropDatabase } from '../../../test/drop-database';
import { migrationsFolder, runMigrations } from './migrate';

/** 指定した移行（tag）までを含む移行フォルダーを一時的に作る */
function migrationsUpTo(lastTag: string): string {
  const src = migrationsFolder();
  const journal = JSON.parse(readFileSync(path.join(src, 'meta/_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  const end = journal.entries.findIndex((e) => e.tag === lastTag);
  if (end < 0) throw new Error(`移行が見つかりません: ${lastTag}`);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mirai-migrations-'));
  mkdirSync(path.join(dir, 'meta'));
  const entries = journal.entries.slice(0, end + 1);
  for (const e of entries)
    copyFileSync(path.join(src, `${e.tag}.sql`), path.join(dir, `${e.tag}.sql`));
  writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
  return dir;
}

describe('runMigrations', () => {
  it('適用済みのDBに再実行しても変更しない（冪等）', async () => {
    const url = inject('databaseDirectUrl');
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
      expect.arrayContaining([
        'site_publications',
        'site_domains',
        'preview_shares',
        'ai_runs',
        'extensions',
        'extension_versions',
        'extension_installations',
        'extension_deliveries',
        'billing_accounts',
        'billing_events',
        'billing_invoices',
        'support_tickets',
        'support_messages',
      ]),
    );
    // jobs・audit_events はシステム（組織なし）の行も持つため、別の方針（0002）で扱う
    const unprotected = r.rows
      .filter((x) => !(x.relrowsecurity && x.relforcerowsecurity))
      .map((x) => x.relname)
      .filter((n) => !['jobs', 'audit_events'].includes(n));
    expect(unprotected).toEqual([]);
  });

  it('既存のデータがあるDBを、アプリの非特権ロールで最新まで移行できる（0004 → 0005 のサブドメイン補完）', async () => {
    const adminUrl =
      process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://mirai:mirai@localhost:5432/postgres';
    const dbName = `mirai_test_upgrade_${randomBytes(3).toString('hex')}`;
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`create database "${dbName}"`);
    await admin.end();
    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    const dir = migrationsUpTo('0004_ai_runs');
    try {
      await runMigrations(url.toString(), dir);
      const c = new pg.Client({ connectionString: url.toString() });
      await c.connect();
      try {
        // 移行に使うロールが RLS を迂回できないこと（本番と同じ条件で試す）
        const role = await c.query(
          'select rolsuper, rolbypassrls from pg_roles where rolname = current_user',
        );
        expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
        await c.query('begin');
        await c.query(`select set_config('app.bypass_rls', 'on', true)`);
        const org = await c.query(
          `insert into organizations (name, slug) values ('移行の確認', 'upgrade-org') returning id`,
        );
        const site = await c.query(
          `insert into sites (org_id, name, slug) values ($1, '既存サイト', 'old-site') returning id`,
          [org.rows[0].id],
        );
        await c.query('commit');

        await runMigrations(url.toString());

        await c.query('begin');
        await c.query(`select set_config('app.bypass_rls', 'on', true)`);
        const r = await c.query('select subdomain from sites where id = $1', [site.rows[0].id]);
        await c.query('commit');
        const id = (site.rows[0].id as string).replace(/-/g, '').slice(0, 6);
        expect(r.rows[0].subdomain).toBe(`old-site-${id}`);
        // 移行の後に、組織をまたぐ設定が接続に残っていないこと
        const after = await c.query(`select current_setting('app.bypass_rls', true) as v`);
        expect(after.rows[0].v ?? '').not.toBe('on');
      } finally {
        await c.end();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await dropDatabase(adminUrl, dbName);
    }
  });
});
