import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { dropDatabase } from '../../../test/drop-database';
import { runMigrations } from '../db/migrate';
import { migrationsFolder } from '../db/migrations';

/**
 * The plan migration (0025_voxigon_plans) on a database that already has contracts: the old keys are renamed, nothing
 * else changes, and the old keys are refused afterwards. It runs as the unprivileged role of the application, like in
 * production, so a missing row-level-security setting would leave the old keys in place and fail this test.
 */

const PLANS_MIGRATION = '0025_voxigon_plans';
const adminUrl =
  process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://mirai:mirai@localhost:5432/postgres';

/** A copy of the migrations that ends just before the plan migration */
function migrationsBeforePlans(): string {
  const src = migrationsFolder();
  const journal = JSON.parse(readFileSync(path.join(src, 'meta/_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  const end = journal.entries.findIndex((e) => e.tag === PLANS_MIGRATION);
  if (end < 0) throw new Error(`Migration not found: ${PLANS_MIGRATION}`);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mirai-migrations-'));
  mkdirSync(path.join(dir, 'meta'));
  const entries = journal.entries.slice(0, end);
  for (const e of entries)
    copyFileSync(path.join(src, `${e.tag}.sql`), path.join(dir, `${e.tag}.sql`));
  writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
  return dir;
}

describe('plan migration', () => {
  const dbName = `mirai_test_plans_${randomBytes(3).toString('hex')}`;
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  let c: pg.Client;
  let dir: string;

  async function system<T>(fn: () => Promise<T>): Promise<T> {
    await c.query('begin');
    try {
      await c.query(`select set_config('app.bypass_rls', 'on', true)`);
      const r = await fn();
      await c.query('commit');
      return r;
    } catch (err) {
      await c.query('rollback');
      throw err;
    }
  }

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`create database "${dbName}"`);
    await admin.end();
    dir = migrationsBeforePlans();
    await runMigrations(url.toString(), dir);
    c = new pg.Client({ connectionString: url.toString() });
    await c.connect();
  });
  afterAll(async () => {
    await c?.end();
    if (dir) rmSync(dir, { recursive: true, force: true });
    await dropDatabase(adminUrl, dbName);
  });

  it('renames the keys of existing contracts and refuses the old keys afterwards', async () => {
    const rows = [
      ['free', 'free', 'stripe', null, null],
      ['starter', 'starter', 'stripe', 'price_a', null],
      ['business', 'business', 'stripe', 'price_b', null],
      ['manual', 'business', 'manual', null, null],
      ['checkout', 'free', 'stripe', null, 'starter'],
      ['checkout-b', 'free', 'stripe', null, 'business'],
    ] as const;
    await system(async () => {
      for (const [slug, plan, source, price, checkout] of rows) {
        const org = await c.query(
          `insert into organizations (name, slug) values ($1, $1) returning id`,
          [slug],
        );
        await c.query(
          `insert into billing_accounts (org_id, plan, source, stripe_price_id, checkout_plan, cancel_at_period_end)
           values ($1, $2, $3, $4, $5, true)`,
          [org.rows[0].id, plan, source, price, checkout],
        );
        await c.query(
          `insert into audit_events (org_id, action, target_type, target_id, data)
           values ($1::uuid, 'billing.synced', 'billing', $1::text, $2)`,
          [org.rows[0].id, JSON.stringify({ plan })],
        );
      }
    });

    await runMigrations(url.toString());

    const after = await system(() =>
      c.query(
        `select o.slug, a.plan, a.billing_interval, a.checkout_plan, a.checkout_interval, a.source,
                a.cancel_at_period_end, a.free_after_end, a.scheduled_plan, a.limit_overrides
           from billing_accounts a join organizations o on o.id = a.org_id order by o.created_at, o.slug`,
      ),
    );
    const bySlug = Object.fromEntries(after.rows.map((r) => [r.slug as string, r]));
    expect(bySlug.free).toMatchObject({ plan: 'free', billing_interval: null });
    expect(bySlug.starter).toMatchObject({ plan: 'personal', billing_interval: 'month' });
    expect(bySlug.business).toMatchObject({ plan: 'team', billing_interval: 'month' });
    // A manual contract has no Stripe interval
    expect(bySlug.manual).toMatchObject({ plan: 'team', source: 'manual', billing_interval: null });
    expect(bySlug.checkout).toMatchObject({
      plan: 'free',
      checkout_plan: 'personal',
      checkout_interval: 'month',
    });
    expect(bySlug['checkout-b']).toMatchObject({ checkout_plan: 'team' });
    for (const r of after.rows)
      expect(r).toMatchObject({
        cancel_at_period_end: true,
        free_after_end: false,
        scheduled_plan: null,
        limit_overrides: null,
      });

    // The history of what happened is not rewritten
    const audit = await system(() => c.query(`select data->>'plan' as plan from audit_events`));
    expect(audit.rows.map((r) => r.plan).sort()).toEqual(rows.map((r) => r[1]).sort());

    // The old keys are accepted nowhere
    for (const [column, value] of [
      ['plan', 'starter'],
      ['plan', 'business'],
      ['checkout_plan', 'starter'],
      ['scheduled_plan', 'business'],
      ['billing_interval', 'week'],
    ])
      await expect(
        system(() => c.query(`update billing_accounts set ${column} = $1`, [value])),
        `${column} = ${value}`,
      ).rejects.toThrow(/violates check constraint/);
    // Enterprise is a plan in force, never something to buy or to schedule
    await system(() => c.query(`update billing_accounts set plan = 'enterprise'`));
    await expect(
      system(() => c.query(`update billing_accounts set checkout_plan = 'enterprise'`)),
    ).rejects.toThrow(/violates check constraint/);

    // The bypass setting of the migration does not stay on the connection
    const v = await c.query(`select current_setting('app.bypass_rls', true) as v`);
    expect(v.rows[0].v ?? '').not.toBe('on');
  });

  it('keeps sales inquiries out of reach of tenant-level code', async () => {
    const client = new pg.Client({ connectionString: inject('databaseUrl') });
    await client.connect();
    try {
      const r = await client.query(
        `select relrowsecurity, relforcerowsecurity from pg_class where relname = 'sales_inquiries'`,
      );
      expect(r.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      const insert = `insert into sales_inquiries (request_id, company, name, email, message, locale, purge_after)
                      values ($1, 'c', 'n', 'e@example.com', 'm', 'ja', now())`;
      const key = `rls-${randomBytes(4).toString('hex')}`;
      // Without any setting, and with an organization set as a tenant: no rows, no writes
      for (const org of ['', '00000000-0000-4000-8000-000000000000']) {
        await client.query('begin');
        await client.query(`select set_config('app.org_id', $1, true)`, [org]);
        expect((await client.query('select id from sales_inquiries')).rows).toEqual([]);
        await expect(client.query(insert, [key])).rejects.toThrow(/row-level security/);
        await client.query('rollback');
      }
    } finally {
      await client.end();
    }
  });
});
