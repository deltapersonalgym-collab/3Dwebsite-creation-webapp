import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import type { Database } from '../src/server/db/client';
import { withSystem, type Tx } from '../src/server/db/tenant';

/** Until `check` holds */
export async function eventually(check: () => Promise<boolean> | boolean, what: string) {
  for (const until = Date.now() + 10_000; Date.now() < until; await sleep(20))
    if (await check()) return;
  throw new Error(`Never happened: ${what}`);
}

/**
 * Somebody else's transaction: it has done `work` and is not committed yet, so nobody sees the change, but its locks are
 * held. This is the moment in which two operations miss each other.
 */
export async function inAnotherTransaction(db: Database, work: (tx: Tx) => Promise<unknown>) {
  let ready!: (pid: number) => void;
  let end!: () => void;
  const started = new Promise<number>((resolve) => (ready = resolve));
  const ended = new Promise<void>((resolve) => (end = resolve));
  const done = withSystem(db, async (tx) => {
    await work(tx);
    const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    ready(rows[0]!.pid);
    await ended;
  });
  const pid = await Promise.race([started, done.then(() => 0)]);
  return {
    async commit() {
      end();
      await done;
    },
    /** Until somebody waits for one of its locks */
    blocksSomebody: () =>
      eventually(async () => {
        const { rows } = await db.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`,
        );
        return rows[0]!.n > 0;
      }, 'somebody waits for the other transaction'),
  };
}
