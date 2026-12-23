import { desc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import type { Database } from '../db/client';
import { billingEvents, billingInvoices } from '../db/schema';
import { withSystem } from '../db/tenant';
import { changePlan, reconcileBilling, refreshBilling, startCheckout } from '../services/billing';

// Which card pays (T-106). Stripe keeps a card on the subscription and one on the customer, and charges the first
let b: BillingFixture;
let db: Database;

beforeAll(async () => {
  b = await startBilling();
  ({ db } = b);
});
afterEach(() => {
  b.fake.setHold(false);
  b.fake.failNextApiCalls(0);
});
afterAll(() => b.stop());

type Owner = Awaited<ReturnType<typeof createOwner>>;

async function subscribed(orgName: string) {
  const o = await createOwner(db, { orgName });
  const s = await b.subscribe(o, 'personal');
  return { o, ...s, first: b.fake.subscriptions.get(s.subscriptionId)!.default_payment_method! };
}
/** The two cards at Stripe, and the one we remember */
async function cards(o: Owner) {
  const a = await b.account(o.org.id);
  return {
    subscription: b.fake.subscriptions.get(a.stripeSubscriptionId!)!.default_payment_method,
    customer: b.fake.customers.get(a.stripeCustomerId!)!.invoice_settings.default_payment_method,
    ours: a.stripePaymentMethod,
  };
}
const all = (card: string) => ({ subscription: card, customer: card, ours: card });
const expire = (card: string) => (b.fake.paymentMethods.get(card)!.works = false);
const stateOf = async (o: Owner) => (await b.state(o.org.id)).state;
/** Newest first */
const invoices = async (o: Owner) =>
  (
    await withSystem(db, (tx) =>
      tx
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.orgId, o.org.id))
        .orderBy(desc(billingInvoices.issuedAt)),
    )
  ).map((i) => i.status);
const payAttempts = (customer: string) =>
  b.fake.apiCalls.filter((c) => {
    const invoice = c.path.match(/^\/v1\/invoices\/([^/]+)\/pay$/)?.[1];
    return invoice && b.fake.invoices.get(invoice)?.customer === customer;
  }).length;
const PAY = /^POST \/v1\/invoices\/[^/]+\/pay$/;

describe('the card that is charged', () => {
  it('is the one of the checkout first, and the portal shows it as the default', async () => {
    const { o, first } = await subscribed('最初のカード');
    expect(await cards(o)).toEqual(all(first));
  });

  it('is the one chosen in the portal from the next renewal on', async () => {
    const { o, customer, subscriptionId, first } = await subscribed('カードの差し替え');
    const second = await b.fake.updateCard(customer);
    await b.runJobs();
    expect(await cards(o)).toEqual(all(second));
    // Nothing was open, so nothing is charged now
    expect(b.charged(customer)).toBe(1_980);
    expect(payAttempts(customer)).toBe(0);

    expire(first);
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect(await stateOf(o)).toBe('active');
    expect(b.charged(customer)).toBe(2 * 1_980);

    // Back to the first card: the same request as for the first change must not be answered from Stripe's memory
    b.fake.paymentMethods.get(first)!.works = true;
    await b.fake.updateCard(customer, { saved: first });
    await b.runJobs();
    await b.fake.updateCard(customer, { saved: second });
    await b.runJobs();
    await b.fake.updateCard(customer, { saved: first });
    await b.runJobs();
    expect(await cards(o)).toEqual(all(first));
  });

  it('is the one an operator sets on the subscription in the Dashboard', async () => {
    const { o, subscriptionId } = await subscribed('運営が差し替え');
    const card = await b.fake.setCardInDashboard(subscriptionId);
    await b.runJobs();
    expect(await cards(o)).toEqual(all(card));
  });

  it('is the one of the new checkout after an earlier contract has ended', async () => {
    const { o, customer, subscriptionId } = await subscribed('もう一度申し込む');
    await b.fake.cancelInDashboard(subscriptionId);
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect(await stateOf(o)).toBe('ended');
    // Changed in the portal although nothing is to be paid any more. It is older than the card of the checkout below
    expire(await b.fake.updateCard(customer));
    await b.runJobs();

    const { url } = await startCheckout(o.ctx, { plan: 'personal' });
    const r = await b.fake.completeCheckout(url.split('/').at(-1)!);
    if (!r.ok) throw new Error(r.reason);
    const entered = r.subscription.default_payment_method!;
    await b.runJobs();
    expect(await cards(o)).toEqual(all(entered));
    await b.fake.advance(r.subscription.id);
    await b.runJobs();
    expect(await stateOf(o)).toBe('active');
  });

  it('is the one chosen last, also for an upgrade that is faster than the notification', async () => {
    const { o, customer, first } = await subscribed('通知より先に変更');
    expire(first);
    b.fake.setHold(true);
    const second = await b.fake.updateCard(customer);
    expect((await changePlan(o.ctx, { plan: 'team' })).account.plan).toBe('team');
    expect(await cards(o)).toEqual(all(second));
    await b.fake.flush();
    b.fake.setHold(false);
    await b.runJobs();
    expect(await cards(o)).toEqual(all(second));
  });

  it('is corrected by the daily check when the notification got lost', async () => {
    const { o, customer } = await subscribed('カードの通知の取りこぼし');
    b.fake.dropNextEvents(1);
    const second = await b.fake.updateCard(customer);
    const r = await reconcileBilling(db, { orgId: o.org.id });
    expect(r.mismatched[0]?.changed).toEqual(['stripePaymentMethod']);
    expect(await cards(o)).toEqual(all(second));
    await b.runJobs();
    expect((await reconcileBilling(db, { orgId: o.org.id })).mismatched).toEqual([]);
  });

  it('ignores customers that are not ours', async () => {
    const other = await b
      .client()
      .createCustomer({ name: '別のサービス', orgId: 'none', locale: 'ja' }, 'other-customer');
    await b.fake.updateCard(other.id);
    await b.runJobs();
    const events = await withSystem(db, (tx) =>
      tx.select().from(billingEvents).where(eq(billingEvents.customerId, other.id)),
    );
    expect(events.map((e) => [e.type, e.status])).toEqual([['customer.updated', 'ignored']]);
  });
});

describe('an unpaid contract and a new card', () => {
  async function unpaid(orgName: string, renewals = 1) {
    const s = await subscribed(orgName);
    b.fake.setCardFails(s.customer, true);
    for (let i = 0; i < renewals; i++) await b.fake.advance(s.subscriptionId);
    await b.runJobs();
    return s;
  }

  it('pays the open invoice at once, with one attempt', async () => {
    const { o, customer } = await unpaid('すぐに支払う');
    expect(await stateOf(o)).toBe('past_due');
    expect(await invoices(o)).toEqual(['open', 'paid']);
    await b.fake.updateCard(customer);
    await b.runJobs();
    expect(await stateOf(o)).toBe('active');
    expect(await invoices(o)).toEqual(['paid', 'paid']);
    expect(b.charged(customer)).toBe(2 * 1_980);
    expect(payAttempts(customer)).toBe(1);
    expect(await b.mails(o.user.email, 'billing.payment_recovered')).toHaveLength(1);
  });

  it('stays unpaid with a card that is declined, asks the bank once, and takes the next card', async () => {
    const { o, customer } = await unpaid('次のカードも失敗');
    const since = (await b.account(o.org.id)).pastDueSince;
    const declined = await b.fake.updateCard(customer, { works: false });
    await b.runJobs();
    expect(await stateOf(o)).toBe('past_due');
    // Stripe goes on with its retries, now with the card the customer chose
    expect(await cards(o)).toEqual(all(declined));
    await b.fake.resend(b.fake.events.slice(-4).map((e) => e.id));
    await reconcileBilling(db, { orgId: o.org.id });
    await refreshBilling(o.ctx);
    expect(payAttempts(customer)).toBe(1);
    // The attempt neither extends the grace period nor announces the failure again
    expect((await b.account(o.org.id)).pastDueSince).toEqual(since);
    expect(await b.mails(o.user.email, 'billing.payment_failed')).toHaveLength(1);

    await b.fake.updateCard(customer);
    await b.runJobs();
    expect(await stateOf(o)).toBe('active');
    expect(payAttempts(customer)).toBe(2);
    expect(b.charged(customer)).toBe(2 * 1_980);
  });

  it('comes back after the last retry: the newest invoice is a draft that nobody would pay', async () => {
    const { o, customer } = await unpaid('再試行が終わった後', 3);
    expect((await b.account(o.org.id)).subscriptionStatus).toBe('unpaid');
    expect(await stateOf(o)).toBe('restricted');
    expect(await invoices(o)).toEqual(['draft', 'draft', 'open', 'paid']);
    await b.fake.updateCard(customer);
    await b.runJobs();
    expect(await stateOf(o)).toBe('active');
    // Only the period that is running. What is open from the time before is for the operator to decide
    expect(await invoices(o)).toEqual(['paid', 'draft', 'open', 'paid']);
    expect(b.charged(customer)).toBe(2 * 1_980);
  });

  it('tries again when Stripe gave no clear answer, and takes over the rest meanwhile', async () => {
    const { o, customer, first } = await unpaid('支払いの途中の障害');
    b.fake.failNextApiCalls(100, 500, PAY);
    const second = await b.fake.updateCard(customer);
    await b.runJobs();
    b.fake.failNextApiCalls(0);
    expect(await stateOf(o)).toBe('past_due');
    expect(await cards(o)).toEqual({ subscription: second, customer: second, ours: first });
    const events = await withSystem(db, (tx) =>
      tx.select().from(billingEvents).where(eq(billingEvents.customerId, customer)),
    );
    expect(new Set(events.map((e) => e.status))).toEqual(new Set(['processed']));

    await reconcileBilling(db, { orgId: o.org.id });
    expect(await stateOf(o)).toBe('active');
    expect(await cards(o)).toEqual(all(second));
    expect(b.charged(customer)).toBe(2 * 1_980);
  });

  it('keeps the old card when the subscription does not accept the new one', async () => {
    const { o, customer, first } = await unpaid('使えない支払い方法');
    b.fake.failNextApiCalls(100, 400, /^POST \/v1\/subscriptions\//);
    const second = await b.fake.updateCard(customer);
    await b.runJobs();
    b.fake.failNextApiCalls(0);
    // Not paid with the old card, and the choice of the customer is not overwritten
    expect(payAttempts(customer)).toBe(0);
    expect(await cards(o)).toEqual({ subscription: first, customer: second, ours: first });
    await reconcileBilling(db, { orgId: o.org.id });
    expect(await stateOf(o)).toBe('active');
    expect(await cards(o)).toEqual(all(second));
  });

  it('is up to date when the owner comes back from the portal, before any notification', async () => {
    const { o, customer } = await unpaid('管理画面から戻る');
    b.fake.setHold(true);
    await b.fake.updateCard(customer);
    await expect(refreshBilling({ ...o.ctx, role: 'admin' })).rejects.toMatchObject({
      status: 403,
    });
    const ov = await refreshBilling(o.ctx);
    expect(ov.account.state).toBe('active');
    expect(ov.invoices!.map((i) => i.status)).toEqual(['paid', 'paid']);
    await b.fake.flush('reverse');
    b.fake.setHold(false);
    await b.runJobs();
    expect(await stateOf(o)).toBe('active');
    expect(b.charged(customer)).toBe(2 * 1_980);
  });
});
