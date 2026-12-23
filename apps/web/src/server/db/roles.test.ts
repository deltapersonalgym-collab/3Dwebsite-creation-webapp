import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner, PNG_1x1 } from '../../../test/factories';
import { neonLikeDatabase, type NeonLikeDatabase } from '../../../test/neon-roles';
import { getAsset, uploadAsset } from '../services/assets';
import { applyEdit, createSite, getDraft, listSites } from '../services/sites';
import { createDb, type Database } from './client';
import { formatReport } from '../doctor/report';
import { runDoctor } from './doctor';
import { databaseErrorCode } from './errors';
import { runMigrations } from './migrate';
import { auditEvents, sites } from './schema';
import { withOrg, withSystem } from './tenant';

const superuserUrl = process.env.TEST_DATABASE_SUPERUSER_URL;

/**
 * The role model of infra/db/neon-setup.sql: the tables belong to voxigon_owner, the app connects
 * as voxigon_app. Creating such roles needs a superuser, so this only runs with
 * TEST_DATABASE_SUPERUSER_URL (set in CI; see docs/DATABASE.md for running it locally).
 */
describe.skipIf(!superuserUrl)('roles of infra/db/neon-setup.sql', () => {
  const suffix = `_${randomBytes(4).toString('hex')}`;
  let neon: NeonLikeDatabase;
  let app: { db: Database; pool: { end(): Promise<void> } };
  let owner: typeof app;
  const refused = async (work: Promise<unknown>) =>
    databaseErrorCode(await work.then(() => null).catch((e: unknown) => e));
  const INSUFFICIENT_PRIVILEGE = '42501';

  beforeAll(async () => {
    neon = neonLikeDatabase(superuserUrl!, `mirai_test_roles${suffix}`, suffix);
    await neon.create();
    await runMigrations(neon.ownerUrl);
    // Again, as every deployment does
    await runMigrations(neon.ownerUrl);
    app = createDb(neon.appUrl, { max: 4 });
    owner = createDb(neon.ownerUrl, { max: 1, profile: 'admin' });
  });
  afterAll(async () => {
    await Promise.all([app?.pool.end(), owner?.pool.end()]);
    await neon?.drop();
  });

  it('gives neither role a way around row level security', async () => {
    for (const { db } of [app, owner]) {
      const r = await db.execute(sql`
        select r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb, r.rolreplication,
               exists (select 1 from pg_roles b where (b.rolsuper or b.rolbypassrls)
                        and b.oid <> r.oid and pg_has_role(r.oid, b.oid, 'member')) as via_member
          from pg_roles r where r.rolname = current_user`);
      expect(r.rows[0]).toEqual({
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolreplication: false,
        via_member: false,
      });
    }
    // The role of the Neon console does have one. This is why the app must not use it
    const c = new pg.Client({ connectionString: neon.consoleUrl });
    await c.connect();
    const r = await c.query('select rolbypassrls from pg_roles where rolname = current_user');
    await c.end();
    expect(r.rows[0]).toEqual({ rolbypassrls: true });
  });

  it('makes the migration owner the owner of every table, not the app', async () => {
    const r = await app.db.execute<{ owner: string; n: number }>(sql`
      select pg_get_userbyid(c.relowner) as owner, count(*)::int as n
        from pg_class c where c.relnamespace in ('public'::regnamespace, 'drizzle'::regnamespace)
         and c.relkind in ('r', 'S', 'v') group by 1`);
    expect(r.rows.length).toBe(1);
    expect(r.rows[0]!.owner).toMatch(/^voxigon_owner/);
    expect(r.rows[0]!.n).toBeGreaterThan(40);
  });

  it('runs the services as the app, and keeps two organizations apart', async () => {
    const a = await createOwner(app.db, { orgName: '組織A' });
    const b = await createOwner(app.db, { orgName: '組織B' });
    const siteA = (await createSite(a.ctx, { name: 'Aのサイト' })).site;
    const siteB = (await createSite(b.ctx, { name: 'Bのサイト' })).site;
    const draft = await getDraft(a.ctx, siteA.id);
    await applyEdit(a.ctx, siteA.id, {
      baseRevisionId: draft.revision.id,
      ops: [{ op: 'update_meta', changes: { name: 'Aの版' } }],
    });
    const asset = await uploadAsset(
      a.ctx,
      { bytes: PNG_1x1, filename: 'a.png' },
      { rights: 'owned' },
    );

    // Through the services
    expect((await listSites(a.ctx)).map((s) => s.id)).toEqual([siteA.id]);
    await expect(getDraft(b.ctx, siteA.id)).rejects.toMatchObject({ status: 404 });
    await expect(getAsset(b.ctx, asset.asset.id)).rejects.toMatchObject({ status: 404 });

    // Through SQL without any org_id condition: only the database is left to separate them
    const seenBy = (db: Database, orgId: string) =>
      withOrg(db, orgId, (tx) => tx.select({ id: sites.id }).from(sites));
    expect(await seenBy(app.db, a.ctx.orgId)).toEqual([{ id: siteA.id }]);
    expect(await seenBy(app.db, b.ctx.orgId)).toEqual([{ id: siteB.id }]);
    expect(await app.db.select().from(sites)).toEqual([]);
    const changed = await withOrg(app.db, b.ctx.orgId, (tx) =>
      tx.update(sites).set({ name: '乗っ取り' }).where(eq(sites.id, siteA.id)).returning(),
    );
    expect(changed).toEqual([]);
    const smuggled = withOrg(app.db, b.ctx.orgId, (tx) =>
      tx.insert(sites).values({ orgId: a.ctx.orgId, name: 'x', slug: 'x', subdomain: 'x-1' }),
    );
    expect(await refused(smuggled)).toBe(INSUFFICIENT_PRIVILEGE);

    // FORCE ROW LEVEL SECURITY: the owner of the tables is no exception
    expect(await owner.db.select().from(sites)).toEqual([]);
    expect(await seenBy(owner.db, a.ctx.orgId)).toEqual([{ id: siteA.id }]);
  });

  it.each([
    ['switch off row level security', 'alter table sites disable row level security'],
    ['exempt the table owner', 'alter table sites no force row level security'],
    ['drop a policy', 'drop policy tenant_isolation on sites'],
    ['add a permissive policy', 'create policy open on sites using (true)'],
    ['replace the policy functions', 'drop function app_bypass_rls() cascade'],
    ['switch off the audit trigger', 'alter table audit_events disable trigger all'],
    ['skip triggers', 'set session_replication_role = replica'],
    ['empty a table', 'truncate sites'],
    ['create a table', 'create table public.mine (id int)'],
    ['create a schema', 'create schema mine'],
    ['change the migration record', 'delete from drizzle.__drizzle_migrations'],
  ])('does not let the app %s', async (_what, statement) => {
    expect(await refused(app.db.execute(sql.raw(statement)))).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('does not let the app become another role', async () => {
    for (const url of [neon.ownerUrl, neon.consoleUrl]) {
      const role = new URL(url).username;
      expect(await refused(app.db.execute(sql.raw(`set role ${role}`)))).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
    }
  });

  it('keeps the audit history append-only for the app', async () => {
    const [event] = await withSystem(app.db, (tx) =>
      tx.select({ id: auditEvents.id }).from(auditEvents).limit(1),
    );
    expect(event).toBeDefined();
    for (const change of [
      sql`update audit_events set action = 'x' where id = ${event!.id}`,
      sql`delete from audit_events where id = ${event!.id}`,
    ])
      await expect(withSystem(app.db, (tx) => tx.execute(change))).rejects.toThrow();
  });

  it('lets the app read the migration record, which the health check needs', async () => {
    const r = await app.db.execute<{ n: number }>(
      sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
    );
    expect(r.rows[0]!.n).toBeGreaterThan(20);
  });

  it('gives the app its rights on tables of later migrations without further steps', async () => {
    await owner.db.execute(sql`create table later (id serial primary key, note text)`);
    try {
      await app.db.execute(sql`insert into later (note) values ('x')`);
      expect((await app.db.execute(sql`select note from later`)).rows).toEqual([{ note: 'x' }]);
      expect(await refused(app.db.execute(sql`truncate later`))).toBe(INSUFFICIENT_PRIVILEGE);
    } finally {
      await owner.db.execute(sql`drop table later`);
    }
  });

  it('limits statements outside transactions through the roles', async () => {
    const limits = sql`select current_setting('statement_timeout') as statement,
      current_setting('lock_timeout') as lock,
      current_setting('idle_in_transaction_session_timeout') as idle`;
    expect((await app.db.execute(limits)).rows[0]).toEqual({
      statement: '5min',
      lock: '1min',
      idle: '5min',
    });
    expect((await owner.db.execute(limits)).rows[0]).toEqual({
      statement: '0',
      lock: '30s',
      idle: '5min',
    });
  });

  it('restores a backup into a new database (the steps of docs/DATABASE.md)', async () => {
    const { ctx } = await createOwner(app.db, { orgName: '復元する組織' });
    const { site } = await createSite(ctx, { name: '復元するサイト' });
    const target = neonLikeDatabase(superuserUrl!, `mirai_test_restore${suffix}`, suffix);
    const dir = mkdtempSync(path.join(os.tmpdir(), 'voxigon-backup-'));
    const file = path.join(dir, 'backup.dump');
    const run = (command: string, args: string[]) =>
      execFileSync(command, args, {
        env: { ...process.env, PGOPTIONS: '-c app.bypass_rls=on' },
        stdio: 'pipe',
      });
    const rows = async (url: string) => {
      const { db, pool } = createDb(url, { max: 1 });
      try {
        const r = await withSystem(db, (tx) =>
          tx.execute(sql`
            select (select count(*) from organizations) as organizations,
                   (select count(*) from sites) as sites,
                   (select count(*) from site_revisions) as revisions,
                   (select count(*) from audit_events) as audit_events,
                   (select count(*) from users) as users`),
        );
        return r.rows[0];
      } finally {
        await pool.end();
      }
    };
    await target.createDatabase();
    try {
      run('pg_dump', ['--format=custom', '--enable-row-security', '--file', file, neon.ownerUrl]);
      run('pg_restore', [
        ...['--no-owner', '--no-privileges', '--clean', '--if-exists', '--exit-on-error'],
        ...['--dbname', target.ownerUrl, file],
      ]);
      await target.setup();
      await runMigrations(target.ownerUrl);

      const report = await runDoctor({
        DATABASE_URL: target.appUrl,
        DATABASE_DIRECT_URL: target.ownerUrl,
      });
      expect(report.ok, formatReport(report, 'db doctor')).toBe(true);
      expect(await rows(target.appUrl)).toEqual(await rows(neon.appUrl));
      const restored = createDb(target.appUrl, { max: 1 });
      try {
        expect(await restored.db.select().from(sites)).toEqual([]);
        expect((await listSites({ ...ctx, db: restored.db })).map((s) => s.id)).toEqual([site.id]);
      } finally {
        await restored.pool.end();
      }
    } finally {
      await target.dropDatabase();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses to go on with a role that can bypass row level security', async () => {
    // "Add role" in the Neon console makes such roles
    const suffix = `_${randomBytes(4).toString('hex')}`;
    const root = new pg.Client({ connectionString: superuserUrl });
    await root.connect();
    await root.query(`create role voxigon_app${suffix} login bypassrls`);
    try {
      const other = neonLikeDatabase(superuserUrl!, `mirai_test_roles${suffix}`, suffix);
      await expect(other.create()).rejects.toThrow('RLS を迂回できます');
    } finally {
      await root.query(`drop database if exists mirai_test_roles${suffix} with (force)`);
      for (const r of ['voxigon_app', 'voxigon_owner', 'neondb_owner'])
        await root.query(`drop role if exists ${r}${suffix}`);
      await root.end();
    }
  });
});
