import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, inject, it } from 'vitest';
import { FaultProxy, freePort } from '../../../test/fault-proxy';
import { errorResponse } from '../http';
import { createDb, type DbOptions } from './client';
import { DatabaseUnavailableError, isConnectionFailure, isDatabaseUnavailable } from './errors';
import { retryDelay } from './pool';
import { organizations } from './schema';
import { withOrg, withSystem } from './tenant';

const target = inject('databaseDirectUrl');
const ORG = randomUUID();

let proxy: FaultProxy;
const open: ReturnType<typeof createDb>[] = [];

/** A pool that reaches PostgreSQL through the fault proxy */
function connectVia(url: string, options: DbOptions = {}) {
  const state = createDb(url, {
    max: 3,
    connectTimeoutMs: 1_000,
    retryWindowMs: 4_000,
    ...options,
  });
  open.push(state);
  return state;
}

const admin = new pg.Pool({ connectionString: target, max: 1 });

/** Rows in organizations with this slug, read over a separate connection */
async function countOrgs(slug: string): Promise<number> {
  const c = await admin.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('app.bypass_rls', 'on', true)`);
    const r = await c.query('select count(*)::int as n from organizations where slug = $1', [slug]);
    return r.rows[0].n as number;
  } finally {
    await c.query('rollback');
    c.release();
  }
}

beforeEach(async () => {
  proxy = await new FaultProxy(target).start();
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.pool.close(500)));
  await proxy.stop();
});
afterAll(() => admin.end());

describe('retryDelay', () => {
  it('doubles up to a cap, with jitter between half and all of the step', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => retryDelay(n, () => 1))).toEqual([
      100, 200, 400, 800, 1600, 2000, 2000,
    ]);
    expect(retryDelay(3, () => 0)).toBe(200);
  });
});

describe('getting a connection', () => {
  it('waits for a server that is not listening yet', async () => {
    const late = new FaultProxy(target, await freePort());
    const { db } = connectVia(late.url);
    const result = db.execute<{ one: number }>(sql`select 1 as one`);
    setTimeout(() => void late.start(), 400);
    expect((await result).rows).toEqual([{ one: 1 }]);
    await late.stop();
  });

  it.each(['reset', 'starting', 'waking', 'silent'] as const)(
    'retries while new connections fail like this: %s',
    async (mode) => {
      proxy.mode = mode;
      const { db } = connectVia(proxy.url, { connectTimeoutMs: 500 });
      const result = withSystem(db, async () => 'done');
      setTimeout(() => (proxy.mode = 'pass'), 700);
      expect(await result).toBe('done');
      expect(proxy.accepted).toBeGreaterThan(1);
    },
  );

  it('gives up after the retry window, and fails fast while the outage lasts', async () => {
    proxy.mode = 'starting';
    const { db, pool } = connectVia(proxy.url, { retryWindowMs: 600 });
    const first = await withSystem(db, async () => 'x').catch((e: unknown) => e);
    expect(first).toBeInstanceOf(DatabaseUnavailableError);
    expect((first as Error).cause).toMatchObject({ code: '57P03' });
    const tried = proxy.accepted;
    expect(tried).toBeGreaterThan(2);

    const started = Date.now();
    const second = await db.execute(sql`select 1`).catch((e: unknown) => e);
    expect(isDatabaseUnavailable(second)).toBe(true);
    expect(proxy.accepted).toBe(tried + 1);
    expect(Date.now() - started).toBeLessThan(300);

    // The next success ends the outage
    proxy.mode = 'pass';
    await expect(withSystem(db, async () => 'back')).resolves.toBe('back');
    expect(pool.totalCount).toBe(1);
  });

  it('does not retry what a retry cannot fix', async () => {
    const wrongPassword = new URL(proxy.url);
    wrongPassword.password = 'wrong';
    const { db } = connectVia(wrongPassword.toString());
    const err = await db.execute(sql`select 1`).catch((e: unknown) => e);
    expect((err as Error).cause).toMatchObject({ code: '28P01' });
    expect(proxy.accepted).toBe(1);
  });

  it('reports a full pool as unavailable instead of waiting forever', async () => {
    const { db } = connectVia(proxy.url, { max: 1, connectTimeoutMs: 300 });
    await withSystem(db, async () => {
      const err = await db.execute(sql`select 1`).catch((e: unknown) => e);
      expect(isDatabaseUnavailable(err)).toBe(true);
    });
    await expect(db.execute(sql`select 1`)).resolves.toBeTruthy();
  });
});

describe('connections that die', () => {
  it('survives losing idle connections, as when a compute is suspended', async () => {
    const { db, pool } = connectVia(proxy.url);
    await db.execute(sql`select 1`);
    proxy.cut();
    await expect.poll(() => pool.totalCount).toBe(0);
    await expect(withSystem(db, async () => 'ok')).resolves.toBe('ok');
  });

  it('survives the server ending an idle session (57P01)', async () => {
    const { db, pool } = connectVia(target);
    const r = await db.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    await admin.query('select pg_terminate_backend($1)', [r.rows[0]!.pid]);
    await expect.poll(() => pool.totalCount).toBe(0);
    await expect(withSystem(db, async () => 'ok')).resolves.toBe('ok');
  });

  it('checks a connection that was idle, and replaces all that died with it', async () => {
    const { db, pool } = connectVia(proxy.url, { connectTimeoutMs: 400 });
    await Promise.all([1, 2, 3].map(() => db.execute(sql`select pg_sleep(0.05)`)));
    expect(pool.totalCount).toBe(3);
    proxy.freeze();
    // As if the connections had been idle for longer than the check allows
    (pool as unknown as { checkAfterIdleMs: number }).checkAfterIdleMs = 0;
    const started = Date.now();
    await expect(db.execute(sql`select 1`)).resolves.toBeTruthy();
    // One unanswered check (400 ms), not one for each dead connection
    expect(Date.now() - started).toBeLessThan(800);
    expect(pool.totalCount).toBe(1);
  });

  it('starts a transaction again when the connection was already dead at BEGIN', async () => {
    const { db, pool } = connectVia(proxy.url);
    await db.execute(sql`select 1`);
    // The socket dies in the same tick as the connection is taken, before pg can notice
    let runs = 0;
    const result = withOrg(db, ORG, async (tx) => {
      runs++;
      return (await tx.execute<{ org: string }>(sql`select app_org_id()::text as org`)).rows[0]!
        .org;
    });
    proxy.cut();
    expect(await result).toBe(ORG);
    expect(runs).toBe(1);
    expect(pool.totalCount).toBe(1);
  });

  it('never repeats the work of a transaction, and keeps the original error', async () => {
    const { db, pool } = connectVia(proxy.url);
    const slug = `lost-${randomUUID().slice(0, 8)}`;
    let runs = 0;
    const err = await withSystem(db, async (tx) => {
      runs++;
      await tx.insert(organizations).values({ name: 'x', slug });
      proxy.cut();
      await tx.execute(sql`select 1`);
    }).catch((e: unknown) => e);
    expect(isConnectionFailure(err)).toBe(true);
    expect(isDatabaseUnavailable(err)).toBe(false);
    expect((err as { query?: string }).query).toBe('select 1');
    expect(runs).toBe(1);
    expect(await countOrgs(slug)).toBe(0);
    expect(pool.totalCount).toBe(0);
    await expect(withSystem(db, async () => 'ok')).resolves.toBe('ok');
  });

  it('does not run a transaction again when the answer to COMMIT is lost', async () => {
    const { db } = connectVia(proxy.url);
    const slug = `commit-${randomUUID().slice(0, 8)}`;
    let runs = 0;
    const err = await withSystem(db, async (tx) => {
      runs++;
      await tx.insert(organizations).values({ name: 'x', slug });
      proxy.loseAnswerTo('commit');
    }).catch((e: unknown) => e);
    expect(isConnectionFailure(err)).toBe(true);
    expect((err as { query?: string }).query).toBe('commit');
    expect(runs).toBe(1);
    // It was committed: a second run would have failed on the unique slug, or doubled the work
    expect(await countOrgs(slug)).toBe(1);
  });

  it('keeps the process alive when a connection drops between two statements', async () => {
    const { db } = connectVia(proxy.url);
    const uncaught: unknown[] = [];
    const onError = (e: unknown) => uncaught.push(e);
    process.on('uncaughtException', onError);
    try {
      const err = await withSystem(db, async (tx) => {
        await tx.execute(sql`select 1`);
        proxy.cut();
        // Nobody listens to the client now: no statement is running and it is not idle in the pool
        await new Promise((r) => setTimeout(r, 100));
        return 'committed?';
      }).catch((e: unknown) => e);
      expect(isConnectionFailure(err)).toBe(true);
      expect(uncaught).toEqual([]);
    } finally {
      process.off('uncaughtException', onError);
    }
  });
});

describe('time limits', () => {
  const show = sql<string>`select current_setting('statement_timeout') as statement,
    current_setting('lock_timeout') as lock,
    current_setting('idle_in_transaction_session_timeout') as idle,
    current_setting('application_name') as name`;

  it('applies inside transactions only, so nothing leaks through a transaction pooler', async () => {
    const { db } = connectVia(target, { max: 1 });
    const before = (await db.execute(show)).rows[0];
    expect((await withSystem(db, (tx) => tx.execute(show))).rows[0]).toEqual({
      statement: '30s',
      lock: '15s',
      idle: '1min',
      name: 'voxigon-web',
    });
    expect((await db.execute(show)).rows[0]).toEqual(before);
  });

  it('gives the worker more time, and migrations no limit', async () => {
    const worker = connectVia(target, { profile: 'worker' });
    expect((await withOrg(worker.db, ORG, (tx) => tx.execute(show))).rows[0]).toEqual({
      statement: '5min',
      lock: '1min',
      idle: '5min',
      name: 'voxigon-worker',
    });
    const migrate = connectVia(target, { profile: 'migrate' });
    expect((await withSystem(migrate.db, (tx) => tx.execute(show))).rows[0]).toMatchObject({
      statement: '0',
      name: 'voxigon-migrate',
    });
  });

  it('cancels a statement that runs too long, and the connection stays usable', async () => {
    const { db, pool } = connectVia(target, { statementTimeoutMs: 200 });
    const err = await withSystem(db, (tx) => tx.execute(sql`select pg_sleep(5)`)).catch(
      (e: unknown) => e,
    );
    expect((err as Error).cause).toMatchObject({ code: '57014' });
    expect(pool.totalCount).toBe(1);
    await expect(db.execute(sql`select 1`)).resolves.toBeTruthy();
  });

  it('stops waiting for a server that no longer answers, and drops the connection', async () => {
    const { db, pool } = connectVia(proxy.url);
    // createDb adds 10 seconds to the statement limit; shorten it for the test
    (pool.options as pg.PoolConfig).query_timeout = 300;
    const err = await withSystem(db, async (tx) => {
      proxy.freeze();
      await tx.execute(sql`select 1`);
    }).catch((e: unknown) => e);
    expect((err as Error).cause).toMatchObject({ message: 'Query read timeout' });
    expect(pool.totalCount).toBe(0);
  });
});

describe('shutdown', () => {
  it('drain closes idle connections, lets running requests finish and keeps nothing', async () => {
    const { db, pool } = connectVia(target);
    await Promise.all([1, 2].map(() => db.execute(sql`select pg_sleep(0.05)`)));
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    const running = withSystem(db, async (tx) => {
      await gate;
      return (await tx.execute<{ one: number }>(sql`select 1 as one`)).rows[0]!.one;
    });
    await pool.drain();
    expect(pool.idleCount).toBe(0);
    await expect(db.execute(sql`select 1`)).resolves.toBeTruthy();
    finish();
    expect(await running).toBe(1);
    await expect.poll(() => pool.totalCount).toBe(0);
  });

  it('close waits for running work, but not longer than it is told to', async () => {
    const { db, pool } = connectVia(target);
    // drizzle sends a query when it is awaited, so then() starts it here
    const quick = db.execute(sql`select pg_sleep(0.2)`).then((r) => r.rowCount);
    await new Promise((r) => setTimeout(r, 50));
    await pool.close(5_000);
    expect(await quick).toBe(1);

    const other = connectVia(target);
    const stuck = withSystem(other.db, (tx) => tx.execute(sql`select pg_sleep(30)`)).catch(
      (e: unknown) => e,
    );
    await new Promise((r) => setTimeout(r, 100));
    const started = Date.now();
    await other.pool.close(200);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(isConnectionFailure(await stuck)).toBe(true);
  });
});

describe('API answer', () => {
  it('is 503 with Retry-After while the database cannot be reached', async () => {
    const cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    const res = errorResponse(new DatabaseUnavailableError(cause, 3));
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    expect(await res.json()).toMatchObject({ error: { code: 'unavailable' } });
    // Every language says that the server cannot be reached, in its own words
    const said = async (locale: 'en' | 'ko') => {
      const body = await errorResponse(new DatabaseUnavailableError(cause, 3), locale).json();
      return (body as { error: { message: string } }).error.message;
    };
    expect(await said('en')).toBe(
      'The server cannot be reached right now. Wait a moment and try again.',
    );
    expect(await said('ko')).toBe(
      '지금은 서버에 연결할 수 없습니다. 잠시 기다린 뒤 다시 시도해 주세요.',
    );
  });
});
