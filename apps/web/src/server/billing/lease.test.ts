import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import { FAKE_PRICES } from '../../../test/fake-stripe';
import { auditEvents, billingAccounts, billingEvents, jobs } from '../db/schema';
import { withSystem } from '../db/tenant';
import {
  changePlan,
  checkoutIsOpen,
  closeCheckout,
  confirmCheckout,
  continueOnFree,
  grantManualPlan,
  previewPlanChange,
  receiveStripeEvent,
  reconcileBilling,
  refreshBilling,
  setCancellation,
  startCheckout,
  withdrawPlanChange,
} from '../services/billing';
import { IN_JOB, IN_REQUEST, LEASE_TIMES } from './lease';

let b: BillingFixture;
/** A connection of its own, to see what others would run into */
let observer: pg.Client;

beforeAll(async () => {
  b = await startBilling();
  observer = new pg.Client({ connectionString: b.settings.DATABASE_URL });
  await observer.connect();
  await observer.query(`select set_config('app.bypass_rls', 'on', false)`);
});
const USUAL = {
  inRequest: IN_REQUEST.waitMs,
  inJob: IN_JOB.waitMs,
  stripeMs: LEASE_TIMES.stripeMs,
};
afterEach(() => {
  IN_REQUEST.waitMs = USUAL.inRequest;
  IN_JOB.waitMs = USUAL.inJob;
  LEASE_TIMES.stripeMs = USUAL.stripeMs;
  b.fake.whilePending = null;
  b.fake.loseNextAnswers(0);
  b.fake.failNextApiCalls(0);
});
afterAll(async () => {
  await observer.end();
  await b.stop();
});

type Owner = Awaited<ReturnType<typeof createOwner>>;
const owner = () => createOwner(b.db, { orgName: 'Stripe takes its time' });
const buy = (o: Owner, plan: 'personal' | 'team' = 'personal') =>
  startCheckout({ ...o.ctx, userEmail: o.user.email }, { plan });
const customersOf = (o: Owner) =>
  [...b.fake.customers.values()].filter((c) => c.metadata.org_id === o.org.id);
const openPagesOf = (o: Owner) =>
  [...b.fake.sessions.values()].filter(
    (s) => s.client_reference_id === o.org.id && s.status === 'open',
  );

const auditOf = (o: Owner, action: string) =>
  withSystem(b.db, (tx) =>
    tx
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.orgId, o.org.id), eq(auditEvents.action, action))),
  );
const setAccount = (o: Owner, values: Partial<typeof billingAccounts.$inferInsert>) =>
  withSystem(b.db, (tx) =>
    tx.update(billingAccounts).set(values).where(eq(billingAccounts.orgId, o.org.id)),
  );
/** As if another process were working on the contract. It never comes back, so it takes `ms` until its turn is over */
const somebodyElseIsAtIt = (o: Owner, ms = 60_000) =>
  setAccount(o, { leaseToken: randomUUID(), leaseUntil: new Date(Date.now() + ms) });
const isFree = async (o: Owner) => {
  const { leaseToken, leaseUntil } = await b.account(o.org.id);
  return leaseToken === null && leaseUntil === null;
};

/** Transactions that stay open, by the process that serves them */
const IDLE = `select pid, xact_start from pg_stat_activity
  where datname = current_database() and pid <> pg_backend_pid() and state like 'idle in transaction%'`;

/** What waits for Stripe together with the request */
async function heldUp(orgId: string): Promise<string[]> {
  const found = [];
  if ((await observer.query(IDLE)).rowCount) found.push('open transaction');
  for (const [table, key] of [
    ['organizations', 'id'],
    ['billing_accounts', 'org_id'],
  ])
    await observer
      .query(`select 1 from ${table} where ${key} = $1 for update nowait`, [orgId])
      .catch((err: { code?: string }) => {
        if (err.code !== '55P03') throw err;
        found.push(`lock on ${table}`);
      });
  return found;
}

describe('while Stripe has not answered (LA-C-105)', () => {
  it('no transaction is open and no row is locked, whatever has been asked for', async () => {
    const o = await owner();
    const problems: Record<string, string[]> = {};
    const step = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
      let asked = 0;
      b.fake.whilePending = async (call) => {
        asked++;
        for (const p of await heldUp(o.org.id)) (problems[name] ??= []).push(`${call}: ${p}`);
      };
      const result = await run();
      if (!asked) (problems[name] ??= []).push('Stripe was not asked at all');
      return result;
    };

    await step('checkout', () => buy(o, 'team'));
    const page = (await step('another checkout', () => buy(o))).url.split('/').at(-1)!;
    await b.fake.completeCheckout(page);
    await step('return from the payment page', () => confirmCheckout(o.ctx, page));
    await step('notifications', () => b.runJobs());
    await step('preview', () => previewPlanChange(o.ctx, { plan: 'team' }));
    await step('higher plan', () => changePlan(o.ctx, { plan: 'team' }));
    await step('lower plan', () => changePlan(o.ctx, { plan: 'personal' }));
    await step('withdrawal of the change', () => withdrawPlanChange(o.ctx));
    await step('cancellation', () => setCancellation(o.ctx, true));
    await step('withdrawal of the cancellation', () => setCancellation(o.ctx, false));
    const { stripeCustomerId } = await b.account(o.org.id);
    b.fake.setHold(true);
    await b.fake.updateCard(stripeCustomerId!);
    await step('return from the portal', () => refreshBilling(o.ctx));
    const second = await b.fake.createSubscriptionDirect(
      stripeCustomerId!,
      FAKE_PRICES.personal.month,
      { org_id: o.org.id, plan: 'personal' },
    );
    await step('second contract', () => reconcileBilling(b.db, { orgId: o.org.id }));
    b.fake.setHold(false);
    expect(b.fake.subscriptions.get(second.id)!.status).toBe('canceled');

    const other = await owner();
    await b.fake.completeCheckout((await buy(other)).url.split('/').at(-1)!);
    await b.runJobs();
    const { stripeSubscriptionId } = await b.account(other.org.id);
    // The notification comes before we have noted down who the customer is
    await setAccount(other, { stripeCustomerId: null, stripeSubscriptionId: null });
    await receiveStripeEvent(b.db, {
      id: 'evt_unknown_customer',
      type: 'customer.subscription.updated',
      created: 1,
      livemode: false,
      data: { object: { id: stripeSubscriptionId, object: 'subscription' } },
    });
    await step('notification about an unknown customer', () => b.runJobs());
    expect((await b.account(other.org.id)).stripeSubscriptionId).toBe(stripeSubscriptionId);

    const leaving = await owner();
    await buy(leaving);
    await step('deletion', () => closeCheckout(b.db, leaving.org.id, IN_JOB));
    expect(openPagesOf(leaving)).toEqual([]);
    expect(problems).toEqual({});
  });

  it('a transaction that the database ends does not leave a second payment page behind', async () => {
    const o = await owner();
    b.fake.whilePending = async (call) => {
      if (call !== 'POST /v1/checkout/sessions') return;
      // What PostgreSQL does after idle_in_transaction_session_timeout
      for (const { pid } of (await observer.query<{ pid: number }>(IDLE)).rows)
        await observer.query('select pg_terminate_backend($1)', [pid]);
    };
    await buy(o).catch(() => null);
    b.fake.whilePending = null;
    await buy(o);
    expect(openPagesOf(o)).toHaveLength(1);
    expect((await b.account(o.org.id)).checkoutSessionId).toBe(openPagesOf(o)[0]!.id);
  });
});

describe('an answer that never arrives', () => {
  it('does not lead to a second customer', async () => {
    const o = await owner();
    b.fake.loseNextAnswers(2, /^POST \/v1\/customers$/);
    await expect(buy(o)).rejects.toMatchObject({ status: 502, code: 'billing_provider_error' });
    await buy(o);
    expect(customersOf(o)).toHaveLength(1);
  });

  it('does not take the customer away again, even if somebody else goes on', async () => {
    const o = await owner();
    b.fake.failNextApiCalls(2, 500, /^POST \/v1\/checkout\/sessions$/);
    await expect(buy(o)).rejects.toMatchObject({ code: 'billing_provider_error' });
    await startCheckout(
      { ...o.ctx, userEmail: 'second-owner@example.com', locale: 'en' },
      { plan: 'personal' },
    );
    expect(customersOf(o)).toHaveLength(1);
  });

  it('does not leave a payment page behind that nobody knows about', async () => {
    const o = await owner();
    b.fake.loseNextAnswers(2, /^POST \/v1\/checkout\/sessions$/);
    await expect(buy(o)).rejects.toMatchObject({ code: 'billing_provider_error' });
    expect(openPagesOf(o)).toHaveLength(1);
    await buy(o);
    expect(openPagesOf(o).map((s) => s.id)).toEqual([
      (await b.account(o.org.id)).checkoutSessionId,
    ]);
  });
});

describe('two operations at the same time', () => {
  it('end with one payment page', async () => {
    const same = await owner();
    const [first, second] = await Promise.all([buy(same), buy(same)]);
    expect(first.url).toBe(second.url);
    expect([first.reused, second.reused].sort()).toEqual([false, true]);
    expect(openPagesOf(same)).toHaveLength(1);

    const different = await owner();
    await Promise.all([buy(different, 'personal'), buy(different, 'team')]);
    expect(openPagesOf(different).map((s) => s.id)).toEqual([
      (await b.account(different.org.id)).checkoutSessionId,
    ]);
    expect(customersOf(different)).toHaveLength(1);
  });

  it('a notification during a change of plan waits for it, and both agree', async () => {
    const o = await owner();
    const { customer } = await b.subscribe(o, 'personal');
    await b.fake.updateCard(customer);
    const change = b.fake.pauseNextApiCall(/^POST \/v1\/subscriptions\//);
    const changing = changePlan(o.ctx, { plan: 'team' });
    await change.asked;
    const notified = b.runJobs();
    change.answer();
    expect((await changing).account).toMatchObject({ state: 'active', plan: 'team' });
    await notified;
    await b.runJobs();
    expect(await b.state(o.org.id)).toMatchObject({ state: 'active', plan: 'team' });
    expect(await b.mails(o.user.email, 'billing.plan_changed')).toHaveLength(1);
    const events = await withSystem(b.db, (tx) =>
      tx
        .select({ status: billingEvents.status })
        .from(billingEvents)
        .where(and(eq(billingEvents.customerId, customer))),
    );
    expect(new Set(events.map((e) => e.status))).toEqual(new Set(['processed']));
  });
});

describe('an operation whose turn does not end in time', () => {
  it('writes nothing any more once somebody else has taken over', async () => {
    const o = await owner();
    const answer = b.fake.pauseNextApiCall(/^POST \/v1\/checkout\/sessions$/);
    const late = buy(o, 'personal').catch((err: unknown) => err);
    await answer.asked;
    await setAccount(o, { leaseUntil: new Date(Date.now() - 1_000) });
    const { url } = await buy(o, 'team');
    const now = await b.account(o.org.id);
    answer.answer();
    expect(await late).toMatchObject({ status: 409, code: 'billing_busy' });
    expect(await b.account(o.org.id)).toEqual(now);
    expect(await auditOf(o, 'billing.checkout_started')).toHaveLength(1);
    // Its page is of no use any more, so nobody may pay there
    expect(openPagesOf(o).map((s) => s.url)).toEqual([url]);
  });

  it('gives up when Stripe does not answer, and lets the next one in', async () => {
    const o = await owner();
    LEASE_TIMES.stripeMs = 1_200;
    const answer = b.fake.pauseNextApiCall(/^POST \/v1\/customers$/);
    const calls = b.fake.apiCalls.length;
    const started = performance.now();
    await expect(buy(o)).rejects.toMatchObject({ status: 502, code: 'billing_provider_error' });
    expect(performance.now() - started).toBeLessThan(4_000);
    // There was no time left to ask again
    expect(b.fake.apiCalls.length - calls).toBe(1);
    expect(await isFree(o)).toBe(true);
    answer.answer();
    LEASE_TIMES.stripeMs = USUAL.stripeMs;
    await buy(o);
    expect(customersOf(o)).toHaveLength(1);
  });

  it('begins nothing that could not end in time', async () => {
    const o = await owner();
    await buy(o, 'team');
    LEASE_TIMES.stripeMs = 1_900;
    b.fake.whilePending = () => new Promise((resolve) => setTimeout(resolve, 400));
    await expect(buy(o)).rejects.toMatchObject({ code: 'billing_provider_error' });
    b.fake.whilePending = null;
    expect([...b.fake.sessions.values()].filter((s) => s.client_reference_id === o.org.id)).toEqual(
      [expect.objectContaining({ status: 'expired' })],
    );
    expect(await isFree(o)).toBe(true);
    LEASE_TIMES.stripeMs = USUAL.stripeMs;
    await buy(o);
    expect(openPagesOf(o)).toHaveLength(1);
  });
});

describe('waiting for the turn', () => {
  it('ends with a clear answer on the screen, and later in the background', async () => {
    const o = await owner();
    const { customer } = await b.subscribe(o, 'personal');
    IN_REQUEST.waitMs = IN_JOB.waitMs = 200;
    await somebodyElseIsAtIt(o);
    const before = await b.account(o.org.id);
    for (const act of [
      () => changePlan(o.ctx, { plan: 'team' }),
      () => setCancellation(o.ctx, true),
      () => refreshBilling(o.ctx),
    ])
      await expect(act()).rejects.toMatchObject({ status: 409, code: 'billing_busy' });

    await b.fake.updateCard(customer);
    await b.runJobs();
    const job = () =>
      withSystem(b.db, (tx) =>
        tx
          .select({ status: jobs.status, attempts: jobs.attempts })
          .from(jobs)
          .where(and(eq(jobs.orgId, o.org.id), eq(jobs.status, 'queued'))),
      );
    expect(await job()).toEqual([{ status: 'queued', attempts: 1 }]);
    expect(await b.account(o.org.id)).toEqual(before);

    await setAccount(o, { leaseUntil: new Date(Date.now() - 1) });
    await b.runJobs();
    expect(await job()).toEqual([]);
    expect((await b.account(o.org.id)).stripePaymentMethod).not.toBe(before.stripePaymentMethod);
  });

  it('counts as a purchase that may still come, as long as it is going on', async () => {
    const o = await owner();
    const open = () => withSystem(b.db, (tx) => checkoutIsOpen(tx, [o.org.id]));
    await buy(o);
    await closeCheckout(b.db, o.org.id, IN_REQUEST);
    expect(await open()).toBe(false);
    await somebodyElseIsAtIt(o);
    expect(await open()).toBe(true);
    IN_REQUEST.waitMs = 200;
    await expect(closeCheckout(b.db, o.org.id, IN_REQUEST)).rejects.toMatchObject({
      code: 'billing_busy',
    });
    await setAccount(o, { leaseUntil: new Date(Date.now() - 1) });
    expect(await open()).toBe(false);
  });
});

describe('a change that does not wait for Stripe', () => {
  /** The contract has ended, and Stripe is asked about it once more */
  async function refreshAfterTheEnd(o: Owner) {
    const { subscriptionId } = await b.subscribe(o, 'personal');
    await b.client().cancelSubscriptionNow(subscriptionId);
    await b.runJobs();
    expect(await b.state(o.org.id)).toMatchObject({ state: 'ended' });
    const answer = b.fake.pauseNextApiCall(/^GET \/v1\/invoices$/);
    const refreshing = refreshBilling(o.ctx);
    await answer.asked;
    return async () => {
      answer.answer();
      return (await refreshing).account;
    };
  }

  it('is not undone by an answer from before: the owner continues on Free', async () => {
    const o = await owner();
    const finish = await refreshAfterTheEnd(o);
    await continueOnFree(o.ctx);
    expect(await finish()).toMatchObject({ state: 'free', endedAt: null, purgeAfter: null });
  });

  it('is not undone by an answer from before: an operator agrees on a contract', async () => {
    const o = await owner();
    const finish = await refreshAfterTheEnd(o);
    // A manual contract does wait, but no longer than the turn may last
    await setAccount(o, { leaseUntil: new Date(Date.now() - 1_000) });
    await grantManualPlan(b.db, o.org.id, 'team', 'by invoice');
    expect(await finish()).toMatchObject({ state: 'active', plan: 'team', source: 'manual' });
  });
});

describe('a manual contract', () => {
  /** An organization that has never asked Stripe for anything, with its account */
  const newcomer = async () => {
    const o = await owner();
    await withSystem(b.db, (tx) => tx.insert(billingAccounts).values({ orgId: o.org.id }));
    return o;
  };

  it('begins when the operation at work is through', async () => {
    const o = await owner();
    const answer = b.fake.pauseNextApiCall(/^POST \/v1\/checkout\/sessions$/);
    const buying = buy(o);
    await answer.asked;
    const granted = grantManualPlan(b.db, o.org.id, 'team', 'by invoice');
    answer.answer();
    await buying;
    await granted;
    // The page that was about to open is closed again
    expect(openPagesOf(o)).toEqual([]);
    expect(await b.state(o.org.id)).toMatchObject({ plan: 'team', source: 'manual' });
  });

  it('does not begin while that operation does not come to an end', async () => {
    const o = await newcomer();
    await somebodyElseIsAtIt(o);
    IN_JOB.waitMs = 200;
    await expect(grantManualPlan(b.db, o.org.id, 'team', null)).rejects.toMatchObject({
      code: 'billing_busy',
    });
    expect(await b.state(o.org.id)).toMatchObject({ state: 'free', source: 'stripe' });
  });

  it('does not begin next to a payment page that opens at the same moment', async () => {
    const o = await newcomer();
    await observer.query('begin');
    await observer.query('select 1 from billing_accounts where org_id = $1 for update', [o.org.id]);
    const granted = grantManualPlan(b.db, o.org.id, 'team', null).catch((err: unknown) => err);
    // It has found nothing to close and waits for the account
    const waiting = `select 1 from pg_locks mine join pg_locks theirs using (transactionid)
      where mine.pid = pg_backend_pid() and mine.granted and not theirs.granted`;
    await expect.poll(async () => (await observer.query(waiting)).rowCount).toBe(1);
    await observer.query(
      `update billing_accounts set checkout_session_id = 'cs_just_opened' where org_id = $1`,
      [o.org.id],
    );
    await observer.query('commit');
    expect(await granted).toMatchObject({ status: 409, code: 'billing_busy' });
    expect(await b.state(o.org.id)).toMatchObject({ state: 'free', source: 'stripe' });
  });
});
