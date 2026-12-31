/** Manual contracts of organizations that Stripe knows too: from a subscription to a manual contract, and back */
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatDateTime } from '@/i18n/format';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import { FAKE_PRICES } from '../../../test/fake-stripe';
import { runAdminCommand } from '../admin';
import type { Database } from '../db/client';
import { billingAccounts, jobs } from '../db/schema';
import { withSystem } from '../db/tenant';
import type { JobContext } from '../jobs/worker';
import { OPS_ALERT_JOB } from '../ops/alerts';
import {
  BILLING_PURGE_JOB,
  billingNoticeHandler,
  getBillingOverview,
  grantManualPlan,
  reconcileBilling,
  revokeManualPlan,
  setCancellation,
  startCheckout,
} from '../services/billing';
import { createPurgeHandler } from '../services/lifecycle';
import { createSite } from '../services/sites';

let b: BillingFixture;
let db: Database;
beforeAll(async () => {
  b = await startBilling();
  ({ db } = b);
});
afterAll(() => b.stop());

type Owner = Awaited<ReturnType<typeof createOwner>>;
const DAY = 86_400_000;
const daysUntil = (d: Date | null) => Math.round((d!.getTime() - Date.now()) / DAY) || 0;

const purgeJobs = (o: Owner) =>
  withSystem(db, (tx) =>
    tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.orgId, o.org.id), eq(jobs.type, BILLING_PURGE_JOB))),
  );
const purge = (o: Owner) =>
  createPurgeHandler().run({
    db,
    job: { payload: { orgId: o.org.id } },
  } as unknown as JobContext);

/** An organization on Team that has scheduled its cancellation, as somebody who changes to Enterprise does first */
async function leavingTeam(orgName: string) {
  const o = await createOwner(db, { orgName });
  const { subscriptionId } = await b.subscribe(o, 'team');
  await expect(grantManualPlan(db, o.org.id, 'enterprise', null)).rejects.toMatchObject({
    code: 'stripe_subscription_active',
  });
  await setCancellation(o.ctx, true);
  await b.runJobs();
  return { o, subscriptionId };
}

describe('from a subscription to a manual contract', () => {
  it('takes over while the subscription runs out, and its end changes nothing', async () => {
    const { o, subscriptionId } = await leavingTeam('Enterpriseへ');
    expect(await b.state(o.org.id)).toMatchObject({ state: 'canceling', plan: 'team' });
    expect(await grantManualPlan(db, o.org.id, 'enterprise', '年契約')).toEqual({ changed: true });
    const agreed = {
      state: 'active',
      plan: 'enterprise',
      source: 'manual',
      servesPublicSites: true,
      periodEnd: null,
      endedAt: null,
      purgeAfter: null,
    };
    expect(await b.state(o.org.id)).toMatchObject(agreed);

    await b.fake.advance(subscriptionId);
    expect(b.fake.subscriptions.get(subscriptionId)!.status).toBe('canceled');
    await b.runJobs();
    expect(await reconcileBilling(db, { orgId: o.org.id })).toMatchObject({
      mismatched: [],
      failed: [],
    });
    expect(await b.state(o.org.id)).toMatchObject(agreed);
    expect(await b.mails(o.user.email, 'billing.contract_ended')).toHaveLength(0);
    expect(await purgeJobs(o)).toHaveLength(0);
  });
});

describe('the end of a manual contract', () => {
  it('is today, also months after the subscription before it ran out', async () => {
    const { o, subscriptionId } = await leavingTeam('何か月も後の終わり');
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    const sub = await b.fake.advance(subscriptionId);
    await b.runJobs();
    sub.ended_at! -= (200 * DAY) / 1000;

    expect(await revokeManualPlan(db, o.org.id)).toMatchObject({ changed: true });
    const e = await b.state(o.org.id);
    expect(e).toMatchObject({ state: 'ended', source: 'stripe', servesPublicSites: false });
    expect(daysUntil(e.endedAt)).toBe(0);
    expect(daysUntil(e.purgeAfter)).toBe(30);
    expect(await b.mails(o.user.email, 'billing.contract_ended')).toHaveLength(1);
    expect((await purgeJobs(o)).map((j) => j.runAt)).toEqual([e.purgeAfter]);

    // Whatever comes from Stripe later, the content stays until that day
    const again = await reconcileBilling(db, { orgId: o.org.id });
    expect(again).toMatchObject({ checked: 1, mismatched: [], failed: [] });
    expect(await b.state(o.org.id)).toMatchObject({
      state: 'ended',
      endedAt: e.endedAt,
      purgeAfter: e.purgeAfter,
    });
    expect(await purge(o)).toEqual({ skipped: 'not_yet' });
  });

  it('leads back to a subscription that still runs', async () => {
    const { o } = await leavingTeam('間違えて付けた契約');
    const before = await b.state(o.org.id);
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    expect(await runAdminCommand(db, ['plan', 'revoke', o.org.slug])).toMatchObject({
      code: 0,
      message: expect.stringContaining('個別の契約をやめました。今の状態：解約の予約中'),
    });
    expect(await b.state(o.org.id)).toMatchObject({
      state: 'canceling',
      plan: 'team',
      interval: 'month',
      periodEnd: before.periodEnd,
      purgeAfter: null,
    });
    expect(await b.mails(o.user.email, 'billing.contract_ended')).toHaveLength(0);
    expect(await purgeJobs(o)).toHaveLength(0);
  });

  it('keeps what the owner chose for the time after the subscription', async () => {
    const o = await createOwner(db, { orgName: 'Freeで続ける予定の組織' });
    const { subscriptionId } = await b.subscribe(o, 'team');
    await createSite(o.ctx, { name: '残すサイト' });
    await setCancellation(o.ctx, true, { continueFree: true });
    await b.runJobs();
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    // The contract that was agreed does not end, whatever was planned for the one before it
    await b.runJobs();
    expect(await reconcileBilling(db, { orgId: o.org.id })).toMatchObject({ mismatched: [] });
    const { account } = await getBillingOverview(o.ctx);
    expect(account).toMatchObject({ state: 'active', cancelAtPeriodEnd: false });

    await revokeManualPlan(db, o.org.id);
    expect(await b.state(o.org.id)).toMatchObject({ state: 'canceling', plan: 'team' });
    const told = await b.mails(o.user.email, 'billing.cancel_scheduled');
    expect(told.map((m) => m.bodyText.includes('契約が終わるとFreeプランに移ります'))).toEqual([
      true,
      true,
    ]);
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect(await b.state(o.org.id)).toMatchObject({
      state: 'free',
      servesPublicSites: true,
      purgeAfter: null,
    });
    expect(await b.mails(o.user.email, 'billing.contract_ended')).toHaveLength(0);
  });

  it('forgets that choice when it ends itself: it was made for the subscription', async () => {
    const o = await createOwner(db, { orgName: 'Freeの予定の後のEnterprise' });
    const { subscriptionId } = await b.subscribe(o, 'team');
    await setCancellation(o.ctx, true, { continueFree: true });
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect(await b.state(o.org.id)).toMatchObject({ state: 'active', plan: 'enterprise' });
    await revokeManualPlan(db, o.org.id);
    expect(await b.state(o.org.id)).toMatchObject({ state: 'ended' });
    expect(await b.account(o.org.id)).toMatchObject({ freeAfterEnd: false });
  });

  it('is reminded of seven days before the content is deleted, not on the day of an earlier end', async () => {
    const o = await createOwner(db, { orgName: '削除の前の知らせ' });
    const remind = () =>
      billingNoticeHandler.run({
        db,
        job: { payload: { orgId: o.org.id, kind: 'purge_reminder' } },
      } as unknown as JobContext);
    await grantManualPlan(db, o.org.id, 'team', null);
    await revokeManualPlan(db, o.org.id);
    expect(await remind()).toEqual({ skipped: 'not_yet' });
    await withSystem(db, (tx) =>
      tx
        .update(billingAccounts)
        .set({ purgeAfter: new Date(Date.now() + 7 * DAY) })
        .where(eq(billingAccounts.orgId, o.org.id)),
    );
    expect(await remind()).toEqual({ notified: 'purge_reminder' });
    expect(await b.mails(o.user.email, 'billing.purge_reminder')).toHaveLength(1);
  });

  it('can be taken back until the content is deleted', async () => {
    const o = await createOwner(db, { orgName: '終わりの取り消し' });
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    const ended = await runAdminCommand(db, ['plan', 'revoke', o.org.slug]);
    expect(ended.message).toContain('公開サイトは停止中');
    expect(ended.message).toContain('日にサイト・素材を削除します');
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    expect(await b.state(o.org.id)).toMatchObject({
      state: 'active',
      servesPublicSites: true,
      purgeAfter: null,
    });
    expect(await purge(o)).toEqual({ skipped: 'active' });

    await revokeManualPlan(db, o.org.id);
    await withSystem(db, (tx) =>
      tx
        .update(billingAccounts)
        .set({ purgedAt: new Date() })
        .where(eq(billingAccounts.orgId, o.org.id)),
    );
    expect(await runAdminCommand(db, ['plan', 'grant', o.org.slug, 'enterprise'])).toMatchObject({
      code: 1,
      message: expect.stringContaining('削除しました'),
    });
  });

  it('says how the organization comes back, and that a plan on sale is no way if none holds its usage', async () => {
    const remind = async (o: Owner) => {
      await withSystem(db, (tx) =>
        tx
          .update(billingAccounts)
          .set({ purgeAfter: new Date(Date.now() + 7 * DAY) })
          .where(eq(billingAccounts.orgId, o.org.id)),
      );
      await billingNoticeHandler.run({
        db,
        job: { payload: { orgId: o.org.id, kind: 'purge_reminder' } },
      } as unknown as JobContext);
    };
    for (const [count, sold] of [
      [4, true],
      [21, false],
    ] as const) {
      const o = await createOwner(db, { orgName: `サイト${count}件の契約の終わり` });
      await grantManualPlan(db, o.org.id, 'enterprise', null);
      await runAdminCommand(db, ['plan', 'limits', o.org.slug, 'sites=150']);
      for (let i = 0; i < count; i++) await createSite(o.ctx, { name: `サイト${i}` });

      const { message } = await runAdminCommand(db, ['plan', 'revoke', o.org.slug]);
      expect(message.includes('今の利用量が収まるプランを申し込むと')).toBe(sold);
      expect(message.includes('Enterpriseの相談を案内しています')).toBe(!sold);
      // The limits that were agreed do not come back with the contract
      expect(message).toContain('plan limitsで決め直してください');
      await runAdminCommand(db, ['plan', 'grant', o.org.slug, 'enterprise']);
      expect((await b.state(o.org.id)).limits.sites).toBe(100);
      await revokeManualPlan(db, o.org.id);
      await remind(o);

      for (const kind of ['billing.contract_ended', 'billing.purge_reminder']) {
        const [mail] = await b.mails(o.user.email, kind);
        expect(mail!.bodyText.includes('今の利用量が収まるプランを申し込'), kind).toBe(sold);
        expect(mail!.bodyText.includes('/ja/enterprise'), kind).toBe(!sold);
      }
    }
  });

  it('closes nothing for an organization on Free', async () => {
    const o = await createOwner(db, { orgName: 'Freeの個別の契約' });
    await grantManualPlan(db, o.org.id, 'free', null);
    await revokeManualPlan(db, o.org.id);
    expect(await b.state(o.org.id)).toMatchObject({ state: 'free', purgeAfter: null });
    expect(await b.mails(o.user.email, 'billing.contract_ended')).toHaveLength(0);
  });

  it('waits for Stripe: without an answer everything stays as it is', async () => {
    const { o, subscriptionId } = await leavingTeam('Stripeの障害の間');
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    b.fake.failNextApiCalls(10, 503, /^GET \/v1\/subscriptions/);
    await expect(revokeManualPlan(db, o.org.id)).rejects.toThrow();
    b.fake.failNextApiCalls(0, 503);
    expect(await b.state(o.org.id)).toMatchObject({ state: 'active', plan: 'enterprise' });
  });
});

describe('a payment page that the owner has opened and left', () => {
  const openPage = async (o: Owner) => {
    const buyer = { ...o.ctx, userEmail: o.user.email };
    return (await startCheckout(buyer, { plan: 'team' })).url.split('/').at(-1)!;
  };
  const grant = (o: Owner) => runAdminCommand(db, ['plan', 'grant', o.org.slug, 'team']);

  it('is closed before the contract begins, so nobody pays there afterwards', async () => {
    const o = await createOwner(db, { orgName: '決済画面を見て戻った組織' });
    const page = await openPage(o);
    expect(await grant(o)).toMatchObject({ code: 0 });
    expect(await b.fake.completeCheckout(page)).toEqual({ ok: false, reason: 'expired' });
    expect((await b.account(o.org.id)).checkoutSessionId).toBeNull();
    expect(await b.state(o.org.id)).toMatchObject({
      state: 'active',
      plan: 'team',
      source: 'manual',
    });
  });

  it('counts if somebody has paid there: the subscription is taken over, and no second contract begins', async () => {
    const o = await createOwner(db, { orgName: '支払いが先' });
    const page = await openPage(o);
    b.fake.setHold(true);
    await b.fake.completeCheckout(page);
    expect(await grant(o)).toMatchObject({
      code: 1,
      message: expect.stringContaining('決済サービスの有料の契約が続いています'),
    });
    expect(await b.state(o.org.id)).toMatchObject({
      state: 'active',
      plan: 'team',
      source: 'stripe',
    });
    b.fake.setHold(false);
    await b.fake.flush();
    await b.runJobs();
  });

  it('holds the contract back as long as Stripe cannot close it', async () => {
    const o = await createOwner(db, { orgName: '閉じられない決済画面' });
    await openPage(o);
    b.fake.failNextApiCalls(10, 503, /^GET \/v1\/checkout\/sessions\//);
    expect(await grant(o)).toMatchObject({ code: 1 });
    b.fake.failNextApiCalls(0, 503);
    expect(await b.state(o.org.id)).toMatchObject({ state: 'free' });
    expect(await grant(o)).toMatchObject({ code: 0 });
  });
});

describe('a subscription that goes on next to a manual contract', () => {
  const alerts = (subscriptionId: string) =>
    withSystem(db, (tx) =>
      tx
        .select({ payload: jobs.payload })
        .from(jobs)
        .where(and(eq(jobs.type, OPS_ALERT_JOB), sql`${jobs.payload}->>'key' = ${subscriptionId}`)),
    );
  const reconcile = (o: Owner) => reconcileBilling(db, { orgId: o.org.id });

  /** A customer whose subscription has ended, now with a manual contract */
  async function agreed(orgName: string) {
    const o = await createOwner(db, { orgName });
    const { subscriptionId, customer } = await b.subscribe(o, 'personal');
    await b.client().cancelSubscriptionNow(subscriptionId);
    await b.runJobs();
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    const buyAgain = () =>
      b.fake.createSubscriptionDirect(customer, FAKE_PRICES.team.month, { org_id: o.org.id });
    return { o, buyAgain };
  }

  it('is reported to the operators and changes nothing', async () => {
    const { o, buyAgain } = await agreed('二重の契約');
    const before = await b.state(o.org.id);
    const sub = await buyAgain();
    await b.runJobs();
    const [alert, ...more] = await alerts(sub.id);
    expect(more).toEqual([]);
    expect(alert!.payload).toMatchObject({ kind: 'billing.double_contract' });
    expect(String(alert!.payload.text)).toContain(o.org.id);
    expect(String(alert!.payload.text)).toContain(sub.id);
    expect(await b.state(o.org.id)).toEqual(before);
    expect(b.fake.subscriptions.get(sub.id)!.status).toBe('active');
    // What was charged is there for the owner to see
    expect((await getBillingOverview(o.ctx)).invoices).toHaveLength(2);
  });

  it('is found by the nightly comparison if the notification did not arrive', async () => {
    const { o, buyAgain } = await agreed('届かなかった通知');
    b.fake.dropNextEvents(2);
    const sub = await buyAgain();
    await b.runJobs();
    expect(await alerts(sub.id)).toEqual([]);
    expect(await reconcile(o)).toMatchObject({
      checked: 1,
      mismatched: [],
      double: [{ orgId: o.org.id, subscriptions: [sub.id] }],
    });
    expect(await alerts(sub.id)).toHaveLength(1);
    const cli = await runAdminCommand(db, ['billing', 'reconcile', o.org.slug]);
    expect(cli.message).toContain(sub.id);
  });

  it('takes over without a break if an operator ends the manual contract', async () => {
    const { o, buyAgain } = await agreed('Stripeの契約が正しい');
    const sub = await buyAgain();
    await b.runJobs();
    expect(await runAdminCommand(db, ['plan', 'revoke', o.org.slug])).toMatchObject({
      code: 0,
      message: expect.stringContaining('今の状態：契約中'),
    });
    expect(await b.state(o.org.id)).toMatchObject({
      state: 'active',
      plan: 'team',
      source: 'stripe',
      servesPublicSites: true,
      purgeAfter: null,
    });
    expect(await b.account(o.org.id)).toMatchObject({ stripeSubscriptionId: sub.id });
    expect(await reconcile(o)).toMatchObject({ mismatched: [], double: [] });
  });

  it('is not chosen among several: the operator is told which ones run and has to end the wrong one first', async () => {
    const { o, subscriptionId } = await leavingTeam('古い契約と作り直した契約');
    const { stripeCustomerId: customer } = await b.account(o.org.id);
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    const renewed = await b.fake.createSubscriptionDirect(customer!, FAKE_PRICES.personal.year, {
      org_id: o.org.id,
    });
    await b.runJobs();
    const before = { state: await b.state(o.org.id), charged: b.charged(customer!) };
    const revoke = () => runAdminCommand(db, ['plan', 'revoke', o.org.slug]);

    const refused = await revoke();
    expect(refused.code).toBe(1);
    const day = (seconds: number) =>
      formatDateTime(new Date(seconds * 1000), 'ja', { style: 'long', dateOnly: true });
    const until = (id: string) =>
      day(b.fake.subscriptions.get(id)!.items.data[0]!.current_period_end);
    const lines = refused.message.split('\n');
    expect(lines[0]).toBe('決済サービスに、続いている契約が2件あります。残す契約を決めてください');
    expect(lines.slice(1, -1).sort()).toEqual(
      [
        `  ${subscriptionId}：Team（月払い）。${until(subscriptionId)}に終了`,
        `  ${renewed.id}：Personal（年払い）。${until(renewed.id)}に更新`,
      ].sort(),
    );
    expect(lines.at(-1)).toContain('残さない契約をStripeのダッシュボードですぐに解約してから');
    // Nothing was changed, here or at Stripe, and no money went back
    expect({ state: await b.state(o.org.id), charged: b.charged(customer!) }).toEqual(before);
    for (const id of [subscriptionId, renewed.id])
      expect(b.fake.subscriptions.get(id)!.status).toBe('active');
    const [alert] = await alerts(renewed.id);
    expect(String(alert!.payload.text)).toContain(
      '続いている契約がほかにもあるときは、残さない契約を先に',
    );

    await b.client().cancelSubscriptionNow(subscriptionId);
    await b.runJobs();
    expect(await revoke()).toMatchObject({ code: 0 });
    expect(await b.state(o.org.id)).toMatchObject({
      state: 'active',
      plan: 'personal',
      interval: 'year',
      servesPublicSites: true,
    });
    expect(b.fake.subscriptions.get(renewed.id)!.status).toBe('active');
    expect(b.charged(customer!)).toBe(before.charged);
  });

  it('is no matter for them while it is set to end, but is if that is withdrawn at Stripe', async () => {
    const { o, subscriptionId } = await leavingTeam('解約の取り消し');
    await grantManualPlan(db, o.org.id, 'enterprise', null);
    await b.runJobs();
    expect(await reconcile(o)).toMatchObject({ checked: 1, mismatched: [], double: [] });
    expect(await alerts(subscriptionId)).toEqual([]);
    // Another day can be set there as well. If it lies after the next renewal, that one is still charged
    const sub = b.fake.subscriptions.get(subscriptionId)!;
    const { cancel_at, cancel_at_period_end } = sub;
    const later = sub.items.data[0]!.current_period_end + (40 * DAY) / 1000;
    Object.assign(sub, { cancel_at: later, cancel_at_period_end: false });
    expect(await reconcile(o)).toMatchObject({ double: [{ subscriptions: [subscriptionId] }] });
    Object.assign(sub, { cancel_at, cancel_at_period_end });
    expect(await reconcile(o)).toMatchObject({ double: [] });
    await b.client().setCancelAtPeriodEnd(subscriptionId, false, 'withdrawn-in-the-dashboard');
    await b.runJobs();
    expect(await alerts(subscriptionId)).toHaveLength(1);
    expect(await b.state(o.org.id)).toMatchObject({ plan: 'enterprise', source: 'manual' });
  });
});
