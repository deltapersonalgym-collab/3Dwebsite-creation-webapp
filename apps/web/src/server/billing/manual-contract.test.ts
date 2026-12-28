/** Manual contracts of organizations that Stripe knows too: from a subscription to a manual contract, and back */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import { runAdminCommand } from '../admin';
import type { Database } from '../db/client';
import { billingAccounts, jobs } from '../db/schema';
import { withSystem } from '../db/tenant';
import type { JobContext } from '../jobs/worker';
import {
  BILLING_PURGE_JOB,
  billingNoticeHandler,
  grantManualPlan,
  reconcileBilling,
  revokeManualPlan,
  setCancellation,
} from '../services/billing';
import { createPurgeHandler } from '../services/lifecycle';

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
