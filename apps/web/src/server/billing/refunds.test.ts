/** Refunds that an operator makes in the Stripe Dashboard */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import type { Database } from '../db/client';
import {
  getBillingOverview,
  grantManualPlan,
  reconcileBilling,
  setCancellation,
  startCheckout,
} from '../services/billing';
import { opsCustomerDetail } from '../services/ops-customers';

let b: BillingFixture;
let db: Database;
beforeAll(async () => {
  b = await startBilling();
  ({ db } = b);
});
afterAll(() => b.stop());

type Owner = Awaited<ReturnType<typeof createOwner>>;

/** What the customer reads next to each of these invoices. An operator has to read the same */
async function refunded(o: Owner, ids: string[]) {
  const lists = [
    (await getBillingOverview(o.ctx)).invoices!,
    (await opsCustomerDetail({ db, user: o.user }, o.org.id)).invoices,
  ];
  const [customer, operator] = lists.map((list) =>
    ids.map((id) => {
      const { number } = b.fake.invoices.get(id)!;
      return list.find((i) => i.number === number)!.refundedAmount;
    }),
  );
  expect(operator).toEqual(customer);
  return customer;
}

/** Pays for `periods` months of Personal */
async function customerOf(orgName: string, periods = 1) {
  const o = await createOwner(db, { orgName });
  const { customer, subscriptionId } = await b.subscribe(o, 'personal');
  for (let i = 1; i < periods; i++) await b.fake.advance(subscriptionId);
  await b.runJobs();
  const invoices = b.fake.charges.filter((c) => c.customer === customer).map((c) => c.invoice);
  expect(invoices).toHaveLength(periods);
  return { o, invoices };
}

/** What a comparison of this organization asks Stripe for about invoices and payments */
async function compare(o: Owner) {
  const from = b.fake.apiCalls.length;
  expect(await reconcileBilling(db, { orgId: o.org.id })).toMatchObject({
    mismatched: [],
    failed: [],
  });
  return b.fake.apiCalls
    .slice(from)
    .map((c) => c.path)
    .filter((path) => /invoice|charge/.test(path));
}

describe('a refund in the Dashboard', () => {
  it('stands next to its invoice, and further ones are added to it', async () => {
    const { o, invoices } = await customerOf('一部の返金', 2);
    await b.fake.refundInDashboard(invoices[0]!, 500);
    await b.runJobs();
    expect(await refunded(o, invoices)).toEqual([500, 0]);

    await b.fake.refundInDashboard(invoices[0]!, 300);
    await b.fake.refundInDashboard(invoices[1]!);
    await b.runJobs();
    expect(await refunded(o, invoices)).toEqual([800, 1_980]);
    // The payment itself stays as it was, and so does the contract
    for (const i of (await getBillingOverview(o.ctx)).invoices!)
      expect(i).toMatchObject({ status: 'paid', total: 1_980, amountPaid: 1_980 });
    expect(await b.state(o.org.id)).toMatchObject({ state: 'active', plan: 'personal' });
  });

  it('is found by the nightly comparison without its notification, with one request for all invoices', async () => {
    const { o, invoices } = await customerOf('届かなかった返金の通知', 3);
    b.fake.dropNextEvents(2);
    await b.fake.refundInDashboard(invoices[0]!, 100);
    await b.fake.refundInDashboard(invoices[2]!, 200);
    await b.runJobs();
    expect(await refunded(o, invoices)).toEqual([0, 0, 0]);

    expect(await compare(o)).toEqual(['/v1/invoices', '/v1/charges']);
    expect(await refunded(o, invoices)).toEqual([100, 0, 200]);

    // The bank sent one back: what Stripe says now counts
    b.fake.charges.find((c) => c.invoice === invoices[2])!.refunded = 0;
    await compare(o);
    expect(await refunded(o, invoices)).toEqual([100, 0, 0]);
  });

  it('of the paid period counts for an organization that has a manual contract now', async () => {
    const { o, invoices } = await customerOf('残りの期間の返金');
    await setCancellation(o.ctx, true);
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    await b.fake.refundInDashboard(invoices[0]!, 990);
    await b.runJobs();
    expect(await refunded(o, invoices)).toEqual([990]);
    expect(await b.state(o.org.id)).toMatchObject({ plan: 'enterprise', source: 'manual' });
  });

  it('that cannot be read leaves the known amount, and the contract is brought up to date', async () => {
    const { o, invoices } = await customerOf('支払いを読めない鍵');
    await b.fake.refundInDashboard(invoices[0]!, 500);
    await b.runJobs();
    b.fake.failNextApiCalls(99, 403, /^GET \/v1\/charges/);
    await setCancellation(o.ctx, true);
    await b.runJobs();
    b.fake.failNextApiCalls(0);
    expect(await refunded(o, invoices)).toEqual([500]);
    expect(await b.state(o.org.id)).toMatchObject({ state: 'canceling' });
  });

  it('is unknown if Stripe does not list the payments of invoices, and everything else still arrives', async () => {
    const { o, invoices } = await customerOf('支払いの付かない請求書', 2);
    await b.fake.refundInDashboard(invoices[0]!, 500);
    await b.runJobs();
    b.fake.refusePaymentsOfInvoices = true;
    try {
      await b.fake.refundInDashboard(invoices[1]!, 300);
      await setCancellation(o.ctx, true);
      await b.fake.advance((await b.account(o.org.id)).stripeSubscriptionId!);
      await b.runJobs();
      expect(await b.state(o.org.id)).toMatchObject({ state: 'ended' });
      // Without the payments nothing says which invoice a charge belongs to. The amount from before stays
      expect(await compare(o)).toEqual(['/v1/invoices', '/v1/invoices']);
      expect(await refunded(o, invoices)).toEqual([500, 0]);
    } finally {
      b.fake.refusePaymentsOfInvoices = false;
    }
    await compare(o);
    expect(await refunded(o, invoices)).toEqual([500, 300]);
  });

  it('is asked for again after a failure of Stripe, not given up', async () => {
    const { o, invoices } = await customerOf('請求書の一覧の障害');
    b.fake.dropNextEvents(1);
    await b.fake.refundInDashboard(invoices[0]!, 500);
    const from = b.fake.apiCalls.length;
    b.fake.failNextApiCalls(2, 503, /^GET \/v1\/invoices$/);
    expect(await reconcileBilling(db, { orgId: o.org.id })).toMatchObject({
      failed: [{ orgId: o.org.id }],
    });
    const lists = b.fake.apiCalls.slice(from).filter((c) => c.path === '/v1/invoices');
    expect(lists.map((c) => !!c.params.expand)).toEqual([true, true]);
    await compare(o);
    expect(await refunded(o, invoices)).toEqual([500]);
  });

  it('is not looked for as long as nothing was paid', async () => {
    const o = await createOwner(db, { orgName: 'まだ払っていない' });
    await startCheckout({ ...o.ctx, userEmail: o.user.email }, { plan: 'personal' });
    expect(await compare(o)).toEqual(['/v1/invoices']);
  });
});
