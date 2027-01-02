import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, gt, isNull, not, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { billingAccounts, type BillingAccount } from '../db/schema';
import { withOrg, type Tx } from '../db/tenant';
import { refusal } from '../i18n-errors';
import { JobError } from '../jobs/worker';
import { log } from '../log';
import { holdOrg } from '../services/context';
import { stripeClient } from './connection';
import type { StripeClient } from './stripe';

/**
 * One operation at a time works on the contract of an organization, however long Stripe takes to answer.
 *
 * A row lock would need a transaction that stays open all that time. PostgreSQL ends such a transaction after a minute,
 * while Stripe keeps what it has done, and a few slow answers would use up all connections. So an operation puts its
 * mark on the account, asks Stripe with nothing locked and no connection taken, and writes down each result in a short
 * transaction, which goes through only as long as the mark is still there.
 *
 * The mark loses its force by itself, in case the process does not come back. All requests to Stripe together have to
 * fit into less time than that, so none of them is under way any more when somebody else takes over.
 */
export const LEASE_TIMES = { leaseMs: 90_000, stripeMs: 60_000 };

/** How long an operation waits for its turn, and what it answers when that was not long enough */
export interface Patience {
  waitMs: number;
  busy: () => Error;
}
/** Somebody waits in front of the screen */
export const IN_REQUEST: Patience = {
  waitMs: 15_000,
  busy: () => refusal(409, 'billing_busy'),
};
export const IN_JOB: Patience = {
  waitMs: 60_000,
  busy: () => new JobError('契約の別の処理が続いています', 'billing_busy', true),
};

export interface BillingLease {
  /** For what does not belong to the account, such as an alert */
  db: Database;
  orgId: string;
  /** The account when the turn began */
  account: BillingAccount;
  /** Refuses to begin a request that could no longer end in time */
  stripe: StripeClient;
  /**
   * A short transaction with the account locked. It gets the row as it is now: an owner who continues on Free, or an
   * operator who sets limits, needs nothing from Stripe and does not wait for this turn. Never ask Stripe in here.
   */
  write: <T>(work: (tx: Tx, account: BillingAccount) => Promise<T>) => Promise<T>;
}

/** Condition for the accounts that an operation is working on */
export const leased = gt(billingAccounts.leaseUntil, sql`clock_timestamp()`);

/** Runs `work` when it is this operation's turn. Not from inside another lease or a transaction: it would wait in vain */
export async function withBillingLease<T>(
  db: Database,
  orgId: string,
  patience: Patience,
  work: (lease: BillingLease) => Promise<T>,
): Promise<T> {
  let stripeUntil = 0;
  const stripe = stripeClient(undefined, { timeLeftMs: () => stripeUntil - performance.now() });
  const token = randomUUID();
  const account = await takeTurn(db, orgId, token, patience);
  stripeUntil = performance.now() + LEASE_TIMES.stripeMs;
  const mine = and(eq(billingAccounts.orgId, orgId), eq(billingAccounts.leaseToken, token));
  try {
    return await work({
      db,
      orgId,
      account,
      stripe,
      write: (write) =>
        withOrg(db, orgId, async (tx) => {
          await holdOrg(tx, orgId);
          const [now] = await tx.select().from(billingAccounts).where(mine).for('update');
          if (!now) {
            log.warn('billing.lease_lost', { orgId });
            throw patience.busy();
          }
          return write(tx, now);
        }),
    });
  } finally {
    await withOrg(db, orgId, (tx) =>
      tx.update(billingAccounts).set({ leaseToken: null, leaseUntil: null }).where(mine),
    ).catch((err: unknown) => log.warn('billing.lease_not_released', { orgId, err }));
  }
}

async function takeTurn(db: Database, orgId: string, token: string, patience: Patience) {
  const giveUpAt = performance.now() + patience.waitMs;
  for (let pause = 50; ; pause = Math.min(pause * 1.5, 1_000)) {
    const account = await withOrg(db, orgId, async (tx) => {
      await holdOrg(tx, orgId);
      await tx.insert(billingAccounts).values({ orgId }).onConflictDoNothing();
      const [taken] = await tx
        .update(billingAccounts)
        .set({
          leaseToken: token,
          leaseUntil: sql`clock_timestamp() + make_interval(secs => ${LEASE_TIMES.leaseMs / 1000}::float8)`,
        })
        .where(
          and(
            eq(billingAccounts.orgId, orgId),
            or(isNull(billingAccounts.leaseUntil), not(leased)),
          ),
        )
        .returning();
      return taken;
    });
    if (account) return account;
    // Those who wait at the same time should not all come back at the same time
    const wait = pause * (0.5 + Math.random() / 2);
    if (performance.now() + wait > giveUpAt) throw patience.busy();
    await sleep(wait);
  }
}
