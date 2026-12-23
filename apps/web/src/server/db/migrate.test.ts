import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inject, describe, expect, it } from 'vitest';
import pg from 'pg';
import { dropDatabase } from '../../../test/drop-database';
import { runMigrations } from './migrate';
import { migrationsFolder } from './migrations';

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

/** A migrations folder in which every entry creates one table of the same name */
function folderWith(entries: { tag: string; when: number }[]): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mirai-migrations-'));
  mkdirSync(path.join(dir, 'meta'));
  for (const { tag } of entries)
    writeFileSync(path.join(dir, `${tag}.sql`), `create table "${tag}" ()`);
  writeFileSync(
    path.join(dir, 'meta/_journal.json'),
    JSON.stringify({ entries: entries.map((e, idx) => ({ idx, breakpoints: true, ...e })) }),
  );
  return dir;
}

describe('runMigrations', () => {
  it('has migrations whose dates are in the order in which they run', () => {
    // Otherwise a database that already has the newer one never gets the older one (next test)
    const file = path.join(migrationsFolder(), 'meta/_journal.json');
    const { entries } = JSON.parse(readFileSync(file, 'utf8')) as { entries: { when: number }[] };
    const dates = entries.map((e) => e.when);
    expect(dates).toEqual([...new Set(dates)].sort((a, b) => a - b));
  });

  it('stops before it leaves out a migration that is older than one that already ran', async () => {
    const adminUrl =
      process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://mirai:mirai@localhost:5432/postgres';
    const dbName = `mirai_test_order_${randomBytes(4).toString('hex')}`;
    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    const query = async (target: string, text: string) => {
      const c = new pg.Client({ connectionString: target });
      await c.connect();
      try {
        return (await c.query(text)).rows;
      } finally {
        await c.end();
      }
    };
    const tables = async () =>
      (
        await query(
          url.toString(),
          `select tablename as name from pg_tables where schemaname = 'public' order by 1`,
        )
      ).map((r) => r.name);
    const folders: string[] = [];
    const migrateWith = (entries: { tag: string; when: number }[]) => {
      folders.push(folderWith(entries));
      return runMigrations(url.toString(), folders.at(-1));
    };
    await query(adminUrl, `create database "${dbName}"`);
    try {
      // Two branches made a migration each, and the newer one was merged and deployed first
      const deployed = [
        { tag: '0000_first', when: 1000 },
        { tag: '0001_newer', when: 3000 },
      ];
      await migrateWith(deployed);
      const next = { tag: '0003_next', when: 4000 };
      await expect(
        migrateWith([...deployed, { tag: '0002_older', when: 2000 }, next]),
      ).rejects.toThrow('0002_older');
      expect(await tables()).toEqual(['0000_first', '0001_newer']);

      await migrateWith([...deployed, { tag: '0002_older', when: 3500 }, next]);
      expect(await tables()).toEqual(['0000_first', '0001_newer', '0002_older', '0003_next']);
    } finally {
      for (const dir of folders) rmSync(dir, { recursive: true, force: true });
      await dropDatabase(adminUrl, dbName);
    }
  });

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

  it('keeps the notification addresses that were in use before their owners were asked (0027 → 0028)', async () => {
    const adminUrl =
      process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://mirai:mirai@localhost:5432/postgres';
    const dbName = `mirai_test_upgrade_${randomBytes(3).toString('hex')}`;
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`create database "${dbName}"`);
    await admin.end();
    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    const dir = migrationsUpTo('0027_voxigon_scene_stills');
    try {
      await runMigrations(url.toString(), dir);
      const c = new pg.Client({ connectionString: url.toString() });
      await c.connect();
      try {
        await c.query('begin');
        await c.query(`select set_config('app.bypass_rls', 'on', true)`);
        const org = await c.query(
          `insert into organizations (name, slug) values ('Upgrade', 'upgrade-org') returning id`,
        );
        const orgId = org.rows[0].id as string;
        for (const [slug, emails] of [
          ['a', ['sales@example.com', 'Info@example.com']],
          ['b', ['sales@example.com']],
          ['c', []],
        ] as const) {
          const site = await c.query(
            `insert into sites (org_id, name, slug, subdomain) values ($1, $2, $2, $3) returning id`,
            [orgId, slug, `${slug}-upgrade`],
          );
          await c.query(
            `insert into site_form_settings (org_id, site_id, notify_emails) values ($1, $2, $3)`,
            [orgId, site.rows[0].id, emails],
          );
        }
        await c.query('commit');

        await runMigrations(url.toString());

        await c.query('begin');
        await c.query(`select set_config('app.bypass_rls', 'on', true)`);
        const { rows } = await c.query(
          'select org_id, email, answer from notification_addresses order by email',
        );
        await c.query('commit');
        expect(rows).toEqual([
          { org_id: orgId, email: 'info@example.com', answer: 'accepted' },
          { org_id: orgId, email: 'sales@example.com', answer: 'accepted' },
        ]);
      } finally {
        await c.end();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await dropDatabase(adminUrl, dbName);
    }
  });
});
