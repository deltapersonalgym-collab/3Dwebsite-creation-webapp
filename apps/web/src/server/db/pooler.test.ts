import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { createSite, listSites } from '../services/sites';
import { createDb } from './client';
import { sites } from './schema';
import { withOrg, withSystem } from './tenant';

/**
 * What only shows behind a transaction pooler. Runs with infra/db/pgbouncer-test.sh, which sets
 * TEST_DATABASE_POOL_URL and also sends the rest of the suite through the pooler.
 */
describe.skipIf(!process.env.TEST_DATABASE_POOL_URL)('through a transaction pooler', () => {
  const { db, pool } = createDb(inject('databaseUrl'), { max: 8 });
  afterAll(() => pool.end());

  const startupError = async (url: string, options: pg.ClientConfig) => {
    const client = new pg.Client({ connectionString: url, ...options });
    try {
      await client.connect();
      return null;
    } catch (err) {
      return err as { code?: string; message: string };
    } finally {
      await client.end().catch(() => undefined);
    }
  };

  it('is a pooler: it refuses the startup parameters that Neon refuses', async () => {
    const pooled = await startupError(inject('databaseUrl'), { statement_timeout: 1000 });
    expect(pooled?.message).toContain('unsupported startup parameter: statement_timeout');
    const options = await startupError(inject('databaseUrl'), { options: '-c search_path=public' });
    expect(options?.message).toContain('unsupported startup parameter');
    expect(await startupError(inject('databaseDirectUrl'), { statement_timeout: 1000 })).toBeNull();
  });

  it('moves one client between server connections, and named statements follow it', async () => {
    const client = await pool.connect();
    try {
      const pids = new Set<number>();
      for (let i = 0; i < 40; i++) {
        const r = await client.query<{ pid: number; n: number }>({
          name: 'pooler_probe',
          text: 'select pg_backend_pid() as pid, $1::int as n',
          values: [i],
        });
        expect(r.rows[0]!.n).toBe(i);
        pids.add(r.rows[0]!.pid);
        // Other clients keep further server connections busy, so the pooler has to switch
        if (i % 10 === 0) await Promise.all([1, 2, 3, 4].map(() => db.execute(sql`select 1`)));
      }
      expect(pids.size).toBeGreaterThan(1);
    } finally {
      client.release();
    }
  });

  describe('tenant context', () => {
    let owners: Awaited<ReturnType<typeof createOwner>>[];
    beforeAll(async () => {
      owners = await Promise.all([1, 2, 3].map((n) => createOwner(db, { orgName: `組織${n}` })));
      await Promise.all(owners.map((o, i) => createSite(o.ctx, { name: `サイト${i}` })));
    });

    it('never mixes tenants while many transactions share the server connections', async () => {
      const results = await Promise.all(
        Array.from({ length: 300 }, async (_, i) => {
          const owner = owners[i % owners.length]!;
          // Without the org_id condition of the services, so that only the database separates them
          const rows = await withOrg(db, owner.ctx.orgId, async (tx) => {
            const found = await tx.select({ orgId: sites.orgId }).from(sites);
            if (i % 7 === 0) await tx.execute(sql`select pg_sleep(0.002)`);
            return found;
          });
          return rows.length === 1 && rows[0]!.orgId === owner.ctx.orgId;
        }),
      );
      expect(results.every(Boolean)).toBe(true);
      expect((await listSites(owners[1]!.ctx)).length).toBe(1);
    });

    it('leaves nothing on any server connection', async () => {
      await Promise.all(
        Array.from({ length: 40 }, () => withSystem(db, (tx) => tx.execute(sql`select 1`))),
      );
      const seen = new Map<number, string>();
      await Promise.all(
        Array.from({ length: 80 }, async () => {
          const r = await db.execute<{ pid: number; v: string }>(sql`
            select pg_backend_pid() as pid, pg_sleep(0.005), concat_ws(',',
              nullif(current_setting('app.org_id', true), ''),
              nullif(current_setting('app.bypass_rls', true), ''),
              (select string_agg(name, ',') from pg_settings
                where name like '%timeout' and setting is distinct from reset_val)) as v`);
          seen.set(r.rows[0]!.pid, r.rows[0]!.v);
        }),
      );
      expect(seen.size).toBeGreaterThan(1);
      expect([...new Set(seen.values())]).toEqual(['']);
      // Without a context the tables of the tenants are empty
      expect((await db.select().from(sites)).length).toBe(0);
    });
  });

  it('keeps an advisory lock for the transaction and releases it with it', async () => {
    const key = randomUUID();
    const order: string[] = [];
    const lock = sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    await Promise.all(
      ['a', 'b'].map((name) =>
        withSystem(db, async (tx) => {
          await tx.execute(lock);
          order.push(`${name}+`);
          await tx.execute(sql`select pg_sleep(0.05)`);
          order.push(`${name}-`);
        }),
      ),
    );
    expect(order[0]![0]).toBe(order[1]![0]);
    expect(order[2]![0]).toBe(order[3]![0]);
  });
});
