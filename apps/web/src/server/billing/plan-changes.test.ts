import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import { FAKE_PRICES } from '../../../test/fake-stripe';
import { STRIPE_PRODUCTS } from './list-prices';
import { PLANS } from './plans';
import type { Database } from '../db/client';
import {
  auditEvents,
  billingAccounts,
  billingInvoices,
  jobs,
  memberships,
  sites,
  users,
} from '../db/schema';
import { withSystem } from '../db/tenant';
import {
  changePlan,
  confirmCheckout,
  continueOnFree,
  createPortalSession,
  getBillingOverview,
  previewPlanChange,
  reconcileBilling,
  setCancellation,
  startCheckout,
  withdrawPlanChange,
} from '../services/billing';
import { createSite } from '../services/sites';
import { inviteMember, removeMember } from '../services/members';

let b: BillingFixture;
let db: Database;

beforeAll(async () => {
  b = await startBilling();
  ({ db } = b);
});
afterAll(() => b.stop());

type Owner = Awaited<ReturnType<typeof createOwner>>;
const DAY = 86_400_000;
const days = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / DAY);

async function owner(orgName: string, uiLocale?: 'ja' | 'en' | 'ko') {
  const o = await createOwner(db, { orgName });
  if (uiLocale) await db.update(users).set({ uiLocale }).where(eq(users.id, o.user.id));
  return o;
}
/** Change our copy behind the back of the services */
const setAccount = (o: Owner, values: Partial<typeof billingAccounts.$inferInsert>) =>
  withSystem(db, (tx) =>
    tx.update(billingAccounts).set(values).where(eq(billingAccounts.orgId, o.org.id)),
  );
const invoicesOf = (o: Owner) =>
  withSystem(db, (tx) =>
    tx
      .select()
      .from(billingInvoices)
      .where(eq(billingInvoices.orgId, o.org.id))
      .orderBy(desc(billingInvoices.issuedAt)),
  );
const auditOf = (o: Owner, action: string) =>
  withSystem(db, (tx) =>
    tx
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.orgId, o.org.id), eq(auditEvents.action, action))),
  );
const purgeJobs = (o: Owner) =>
  withSystem(db, (tx) =>
    tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.orgId, o.org.id), eq(jobs.type, 'billing.purge'))),
  );

describe('checkout', () => {
  it('sells the yearly price, in the language of the buyer, with the renewal terms next to the button', async () => {
    const o = await owner('Yearly Studio', 'en');
    const { url } = await startCheckout(
      { ...o.ctx, userEmail: o.user.email, locale: 'en' },
      { plan: 'personal', interval: 'year' },
    );
    const session = b.fake.sessions.get(url.split('/').at(-1)!)!;
    expect(session).toMatchObject({
      locale: 'en',
      client_reference_id: o.org.id,
      metadata: { org_id: o.org.id, plan: 'personal', interval: 'year' },
    });
    expect(session.custom_text.submit?.message).toMatch(/renews automatically every year/);
    const customer = b.fake.customers.get(session.customer)!;
    expect(customer).toMatchObject({ email: o.user.email, preferred_locales: ['en'] });

    await b.fake.completeCheckout(session.id);
    await b.runJobs();
    const e = await b.state(o.org.id);
    expect(e).toMatchObject({ state: 'active', plan: 'personal', interval: 'year' });
    expect(days(new Date(), e.periodEnd!)).toBeGreaterThanOrEqual(365);
    expect(await invoicesOf(o)).toMatchObject([{ total: 17_760, status: 'paid' }]);
    const [mail] = await b.mails(o.user.email, 'billing.subscribed');
    expect(mail!.subject).toBe('[Yearly Studio] Your subscription has started');
    expect(mail!.bodyText).toContain('“Yearly Studio” is now on Personal (yearly).');
  });

  it('makes a new payment page if the price was replaced since the first one', async () => {
    const o = await owner('申込の途中で変わった料金');
    const ctx = { ...o.ctx, userEmail: o.user.email };
    const first = await startCheckout(ctx, { plan: 'personal' });
    const { product } = b.fake.prices.get(FAKE_PRICES.personal.month)!;
    const next = b.fake.newPrice({ product, unit_amount: 2_180, interval: 'month' });
    b.configure({ STRIPE_PRICE_PERSONAL_MONTHLY: next.id });
    try {
      expect(await startCheckout(ctx, { plan: 'personal' })).toMatchObject({ reused: false });
      expect(b.fake.sessions.get(first.url.split('/').at(-1)!)!.status).toBe('expired');
      expect(await startCheckout(ctx, { plan: 'personal' })).toMatchObject({ reused: true });
    } finally {
      b.configure(b.settings);
    }
  });

  it('reuses an open payment page only for the same plan, interval and return page', async () => {
    const o = await owner('決済画面の使い回し');
    const ctx = { ...o.ctx, userEmail: o.user.email };
    const page = `/app/${o.org.slug}/members`;
    const first = await startCheckout(ctx, { plan: 'personal', interval: 'month' });
    expect(await startCheckout(ctx, { plan: 'personal' })).toEqual({
      url: first.url,
      reused: true,
    });
    const yearly = await startCheckout(ctx, { plan: 'personal', interval: 'year' });
    expect(yearly.reused).toBe(false);
    const back = await startCheckout(ctx, { plan: 'personal', interval: 'year', returnTo: page });
    expect(back.reused).toBe(false);
    expect(
      await startCheckout(ctx, { plan: 'personal', interval: 'year', returnTo: page }),
    ).toEqual({ url: back.url, reused: true });
    // Only the last page can still be paid
    const open = [...b.fake.sessions.values()].filter(
      (s) => s.client_reference_id === o.org.id && s.status === 'open',
    );
    expect(open.map((s) => s.url)).toEqual([back.url]);
    // One customer, however often the owner starts
    const customers = [...b.fake.customers.values()].filter((c) => c.metadata.org_id === o.org.id);
    expect(customers).toHaveLength(1);
  });

  it('returns to the page of the organization where the upgrade started, and to no other address', async () => {
    const o = await owner('戻り先');
    const ctx = { ...o.ctx, userEmail: o.user.email };
    const page = `/app/${o.org.slug}/sites/1?tab=languages`;
    const sessionFor = async (returnTo: string) => {
      const { url } = await startCheckout(ctx, { plan: 'personal', returnTo });
      return b.fake.sessions.get(url.split('/').at(-1)!)!;
    };
    const s = await sessionFor(page);
    const billing = `http://127.0.0.1:3999/app/${o.org.slug}/billing`;
    expect(s.success_url).toBe(
      `${billing}/return?session_id={CHECKOUT_SESSION_ID}&to=${encodeURIComponent(page)}`,
    );
    expect(s.cancel_url).toBe(`http://127.0.0.1:3999${page}`);
    for (const evil of [
      '//evil.example/app',
      'https://evil.example/',
      '/\\evil.example',
      'javascript:alert(1)',
      '/app/another-org/billing',
      `/app/${o.org.slug}/../another-org`,
      `/app/${o.org.slug}-2`,
    ]) {
      const e = await sessionFor(evil);
      expect(e.success_url, evil).toBe(
        `${billing}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      );
      expect(e.cancel_url, evil).toBe(`${billing}?checkout=canceled`);
    }
  });

  it('tells the return page which plan was bought, and nothing about sessions of others', async () => {
    const o = await owner('戻りの確認');
    const { sessionId } = await b.subscribe(o, 'team');
    expect(await confirmCheckout(o.ctx, sessionId)).toEqual({ status: 'complete', plan: 'team' });
    const other = await owner('別の組織');
    await expect(confirmCheckout(other.ctx, sessionId)).rejects.toMatchObject({ status: 404 });
  });

  it('does not sell a plan that the usage exceeds, also after the end of a contract', async () => {
    const o = await owner('利用量より小さいプラン');
    const ctx = { ...o.ctx, userEmail: o.user.email };
    const { subscriptionId } = await b.subscribe(o, 'team');
    for (let i = 0; i < 4; i++) await createSite(o.ctx, { name: `サイト${i}` });
    await setCancellation(o.ctx, true);
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect((await b.state(o.org.id)).state).toBe('ended');
    const pages = () =>
      [...b.fake.sessions.values()].filter((s) => s.client_reference_id === o.org.id).length;
    const before = pages();
    // Sites are read-only now, so nobody is asked to reduce them first
    const refused = {
      status: 409,
      code: 'over_plan_limits',
      message:
        '今の利用量がPersonalプランの上限を超えています：サイト4件（上限3件）。契約が終わっている間に減らせるのはメンバーだけです。今の利用量にはTeamプランが必要です',
      details: {
        plan: 'personal',
        over: [{ limit: 'sites', current: 4, max: 3 }],
        requiredPlan: 'team',
      },
    };
    await expect(startCheckout(ctx, { plan: 'personal' })).rejects.toMatchObject(refused);
    expect(pages()).toBe(before);
    // The page says so before somebody tries, and which plan holds everything
    const shown = await getBillingOverview(o.ctx);
    expect(shown.plans.find((p) => p.key === 'personal')!.overLimits).toEqual(refused.details.over);
    expect(shown.fittingPlan).toBe('team');

    // A page that was made while the usage fitted is not handed out again either
    const [site] = await withSystem(db, (tx) =>
      tx.select().from(sites).where(eq(sites.orgId, o.org.id)).limit(1),
    );
    const archive = (archivedAt: Date | null) =>
      withSystem(db, (tx) => tx.update(sites).set({ archivedAt }).where(eq(sites.id, site!.id)));
    await archive(new Date());
    await startCheckout(ctx, { plan: 'personal' });
    await archive(null);
    await expect(startCheckout(ctx, { plan: 'personal' })).rejects.toMatchObject(refused);

    await b.subscribe(o, 'team');
    expect(await b.state(o.org.id)).toMatchObject({ state: 'active', plan: 'team' });
  });

  it('asks to remove members, which is possible after the end of a contract, before a larger plan', async () => {
    const o = await owner('メンバーだけが多い');
    const ctx = { ...o.ctx, userEmail: o.user.email };
    const { subscriptionId } = await b.subscribe(o, 'team');
    await createSite(o.ctx, { name: '残すサイト' });
    const others: string[] = [];
    for (let i = 0; i < 5; i++) others.push((await owner(`所属の元${i}`)).user.id);
    await withSystem(db, (tx) =>
      tx
        .insert(memberships)
        .values(others.map((userId) => ({ orgId: o.org.id, userId, role: 'editor' as const }))),
    );
    await setCancellation(o.ctx, true);
    await b.fake.advance(subscriptionId);
    await b.runJobs();

    const refused = await startCheckout(ctx, { plan: 'personal' }).catch((e) => e);
    expect(refused).toMatchObject({
      code: 'over_plan_limits',
      message: expect.stringContaining('先に減らしてください：メンバー6人（上限5人）'),
    });
    expect(refused.details).not.toHaveProperty('requiredPlan');
    await removeMember(o.ctx, others[0]!);
    expect(await startCheckout(ctx, { plan: 'personal' })).toHaveProperty('url');

    await expect(continueOnFree(o.ctx)).rejects.toMatchObject({
      message: expect.stringContaining('先に減らしてください：メンバー5人（上限3人）'),
    });
    for (const id of others.slice(1, 3)) await removeMember(o.ctx, id);
    expect((await continueOnFree(o.ctx)).account).toMatchObject({ state: 'free' });
  });

  it('knows when no plan on sale holds what is there', async () => {
    const o = await owner('どのプランにも収まらない');
    expect((await getBillingOverview(o.ctx)).fittingPlan).toBe('personal');
    await withSystem(db, (tx) =>
      tx.insert(sites).values(
        Array.from({ length: 21 }, (_, i) => ({
          orgId: o.org.id,
          name: `サイト${i}`,
          slug: `many-${i}`,
          subdomain: `many-${i}-${o.org.id}`,
        })),
      ),
    );
    expect((await getBillingOverview(o.ctx)).fittingPlan).toBeNull();
    await expect(
      startCheckout({ ...o.ctx, userEmail: o.user.email }, { plan: 'team' }),
    ).rejects.toMatchObject({
      code: 'over_plan_limits',
      message: expect.stringContaining('先に減らしてください：サイト21件（上限20件）'),
      details: { plan: 'team', over: [{ limit: 'sites', current: 21, max: 20 }] },
    });
    await setAccount(o, { subscriptionStatus: 'canceled', endedAt: new Date() });
    await expect(continueOnFree(o.ctx)).rejects.toMatchObject({
      code: 'over_plan_limits',
      message: expect.stringContaining('今の利用量にはEnterpriseプランが必要です'),
      details: { requiredPlan: 'enterprise' },
    });
  });

  it('does not sell Enterprise, an unknown plan or a plan under its old name', async () => {
    const o = await owner('売らないプラン');
    const ctx = { ...o.ctx, userEmail: o.user.email };
    for (const plan of ['enterprise', 'free', 'starter', 'business', ''])
      await expect(startCheckout(ctx, { plan })).rejects.toThrow('プランを選んでください');
    await expect(startCheckout(ctx, { plan: 'team', interval: 'week' })).rejects.toThrow();
    expect([...b.fake.sessions.values()].some((s) => s.client_reference_id === o.org.id)).toBe(
      false,
    );
  });
});

describe('change of plan and interval', () => {
  it('charges exactly the previewed difference for a higher plan and keeps the billing date', async () => {
    const o = await owner('上位への変更');
    const { subscriptionId, customer } = await b.subscribe(o, 'personal');
    const before = (await b.state(o.org.id)).periodEnd!;
    // Half of the month is over
    const sub = b.fake.subscriptions.get(subscriptionId)!;
    const item = sub.items.data[0];
    const half = Math.floor((item.current_period_end - item.current_period_start) / 2);
    item.current_period_start -= half;
    item.current_period_end -= half;
    const p = (await previewPlanChange(o.ctx, { plan: 'team' }))!;
    expect(p).toMatchObject({
      mode: 'immediate',
      from: { plan: 'personal', interval: 'month' },
      to: { plan: 'team', interval: 'month' },
      currency: 'jpy',
      creditLeft: 0,
      next: { amount: 7_980 },
    });
    expect(p.credit).toBeGreaterThan(900);
    expect(p.credit).toBeLessThan(1_080);
    expect(p.dueNow).toBeGreaterThan(2_800);
    expect(p.dueNow).toBeLessThan(3_200);
    // A preview changes and charges nothing
    expect(b.charged(customer)).toBe(1_980);
    expect((await b.state(o.org.id)).plan).toBe('personal');

    const change = {
      plan: 'team',
      interval: 'month',
      mode: p.mode,
      prorationDate: p.prorationDate!,
      requestId: randomUUID(),
    };
    const ov = await changePlan(o.ctx, change);
    expect(ov.account).toMatchObject({ state: 'active', plan: 'team', interval: 'month' });
    expect(b.charged(customer)).toBe(1_980 + p.dueNow);
    expect(p.next.at!.getTime()).toBe((await b.state(o.org.id)).periodEnd!.getTime());
    expect(before.getTime() - half * 1000).toBe((await b.state(o.org.id)).periodEnd!.getTime());
    // The same confirmation again (a repeated click, a lost answer) charges nothing more
    await changePlan(o.ctx, change);
    expect(b.charged(customer)).toBe(1_980 + p.dueNow);
    const [mail] = await b.mails(o.user.email, 'billing.plan_changed');
    expect(mail!.bodyText).toContain('Personal（月払い）からTeam（月払い）に変更しました');
    expect(mail!.bodyText).toContain('差額は日割りで精算しました');
    expect(await auditOf(o, 'billing.plan_change_requested')).toMatchObject([
      { data: { from: 'personal', fromInterval: 'month', to: 'team', toInterval: 'month' } },
    ]);
  });

  it('monthly → yearly starts a year now and deducts the unused month', async () => {
    const o = await owner('年払いへの変更');
    const { customer } = await b.subscribe(o, 'personal');
    const p = (await previewPlanChange(o.ctx, { plan: 'team', interval: 'year' }))!;
    expect(p.mode).toBe('immediate');
    expect(p.dueNow).toBe(71_760 - p.credit);
    expect(p.credit).toBeGreaterThan(1_970);
    expect(days(new Date(), p.next.at!)).toBeGreaterThanOrEqual(365);
    expect(p.next.amount).toBe(71_760);
    const ov = await changePlan(o.ctx, {
      plan: 'team',
      interval: 'year',
      mode: p.mode,
      prorationDate: p.prorationDate!,
    });
    expect(ov.account).toMatchObject({ plan: 'team', interval: 'year' });
    expect(days(new Date(), ov.account.periodEnd!)).toBeGreaterThanOrEqual(365);
    expect(b.charged(customer)).toBe(1_980 + p.dueNow);
    expect(ov.invoices).toHaveLength(2);
  });

  it('a lower plan starts when the paid period ends, without a charge or a refund', async () => {
    const o = await owner('下位への変更', 'ko');
    const { subscriptionId, customer } = await b.subscribe(o, 'team', 'year');
    const end = (await b.state(o.org.id)).periodEnd!;
    const p = (await previewPlanChange(o.ctx, { plan: 'personal', interval: 'month' }))!;
    expect(p).toMatchObject({
      mode: 'period_end',
      dueNow: 0,
      credit: 0,
      prorationDate: null,
      next: { amount: 1_980 },
    });
    expect(p.effectiveAt.getTime()).toBe(end.getTime());
    const change = { plan: 'personal', interval: 'month', mode: p.mode };
    const ov = await changePlan(o.ctx, change);
    expect(ov.account).toMatchObject({
      state: 'active',
      plan: 'team',
      interval: 'year',
      features: { approvals: true },
      scheduled: { plan: 'personal', interval: 'month', at: end },
    });
    expect(b.charged(customer)).toBe(71_760);
    // The same again changes nothing
    await changePlan(o.ctx, change);
    expect(await b.mails(o.user.email, 'billing.plan_change_scheduled')).toHaveLength(1);
    expect(b.fake.schedules.size).toBe(1);
    const audited = await reconcileBilling(db, { orgId: o.org.id });
    expect(audited.mismatched).toEqual([]);

    await b.fake.advance(subscriptionId);
    await b.runJobs();
    const a = await b.account(o.org.id);
    expect(a).toMatchObject({
      plan: 'personal',
      billingInterval: 'month',
      scheduledPlan: null,
      scheduledInterval: null,
      scheduledAt: null,
    });
    expect((await b.state(o.org.id)).state).toBe('active');
    expect(b.charged(customer)).toBe(71_760 + 1_980);
    const [mail] = await b.mails(o.user.email, 'billing.plan_changed');
    expect(mail!.bodyText).toContain('Team(연 결제)에서 Personal(월 결제)로 변경했습니다');
    expect(mail!.bodyText).not.toContain('차액');

    // The schedule lets go after its last phase, and everything goes on as before
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect(await b.account(o.org.id)).toMatchObject({ plan: 'personal', stripeScheduleId: null });
    expect(b.charged(customer)).toBe(71_760 + 2 * 1_980);
  });

  it('withdraws or replaces a scheduled change', async () => {
    const o = await owner('予約の取り消し');
    const { customer } = await b.subscribe(o, 'team');
    await expect(withdrawPlanChange(o.ctx)).rejects.toMatchObject({ code: 'change_not_scheduled' });
    await changePlan(o.ctx, { plan: 'personal' });
    const replaced = await changePlan(o.ctx, { plan: 'personal', interval: 'year' });
    expect(replaced.account.scheduled).toMatchObject({ plan: 'personal', interval: 'year' });
    expect([...b.fake.schedules.values()].filter((s) => s.status === 'active')).toHaveLength(1);
    const back = await withdrawPlanChange(o.ctx);
    expect(back.account).toMatchObject({ state: 'active', plan: 'team', scheduled: null });
    expect(await b.mails(o.user.email, 'billing.plan_change_scheduled')).toHaveLength(2);
    expect(await b.mails(o.user.email, 'billing.plan_change_withdrawn')).toHaveLength(1);
    // A higher offer at once also drops the scheduled change
    await changePlan(o.ctx, { plan: 'personal' });
    const yearly = await changePlan(o.ctx, { plan: 'team', interval: 'year' });
    expect(yearly.account).toMatchObject({ plan: 'team', interval: 'year', scheduled: null });
    await b.fake.advance((await b.account(o.org.id)).stripeSubscriptionId!);
    await b.runJobs();
    expect((await b.state(o.org.id)).plan).toBe('team');
    expect(b.charged(customer)).toBeGreaterThanOrEqual(2 * 71_760);
  });

  it('checks the usage before a lower plan, and keeps additions inside it once it is scheduled', async () => {
    const o = await owner('下位の上限');
    await b.subscribe(o, 'team');
    for (let i = 0; i < 4; i++) await createSite(o.ctx, { name: `サイト${i}` });
    const over = { plan: 'personal', over: [{ limit: 'sites', current: 4, max: 3 }] };
    for (const attempt of [previewPlanChange, changePlan])
      await expect(attempt(o.ctx, { plan: 'personal' })).rejects.toMatchObject({
        status: 409,
        code: 'over_plan_limits',
        message: expect.stringContaining('サイト4件（上限3件）'),
        details: over,
      });

    const small = await owner('予約の後の追加');
    await b.subscribe(small, 'team');
    for (let i = 0; i < 3; i++) await createSite(small.ctx, { name: `サイト${i}` });
    await changePlan(small.ctx, { plan: 'personal' });
    await expect(createSite(small.ctx, { name: '4つ目' })).rejects.toMatchObject({
      status: 409,
      code: 'plan_change_scheduled',
      details: { limit: 'sites', max: 3, plan: 'personal' },
    });
    // What fits both plans can still be added
    await inviteMember(small.ctx, { email: `m-${randomUUID()}@example.test`, role: 'viewer' });
    await withdrawPlanChange(small.ctx);
    await createSite(small.ctx, { name: '4つ目' });
  });

  it('does not charge an amount the customer has not seen', async () => {
    const o = await owner('古い見積もり');
    const { subscriptionId, customer } = await b.subscribe(o, 'personal');
    const now = Math.floor(Date.now() / 1000);
    const expired = { status: 409, code: 'preview_expired' };
    for (const wrong of [
      { mode: 'period_end' },
      { mode: 'immediate', prorationDate: now - 16 * 60 },
      { mode: 'immediate', prorationDate: now + 600 },
    ])
      await expect(changePlan(o.ctx, { plan: 'team', ...wrong })).rejects.toMatchObject(expired);
    // The renewal came between the preview and the confirmation
    const p = (await previewPlanChange(o.ctx, { plan: 'team' }))!;
    const item = b.fake.subscriptions.get(subscriptionId)!.items.data[0];
    item.current_period_start = now + 30;
    await expect(
      changePlan(o.ctx, { plan: 'team', mode: p.mode, prorationDate: p.prorationDate! }),
    ).rejects.toMatchObject(expired);
    expect(b.charged(customer)).toBe(1_980);
    expect(await auditOf(o, 'billing.plan_change_requested')).toEqual([]);
  });

  it('keeps the plan when the difference is not paid, and applies the change once it is', async () => {
    const o = await owner('差額の失敗');
    const { customer } = await b.subscribe(o, 'personal');
    b.fake.setCardFails(customer, true);
    const failed = await changePlan(o.ctx, { plan: 'team' }).then(
      () => null,
      (e) => e,
    );
    expect(failed).toMatchObject({ status: 402, code: 'plan_change_payment_failed' });
    expect(failed.details.payUrl).toMatch(/\/invoice\/\d+$/);
    const ov = await getBillingOverview(o.ctx);
    expect(ov.account).toMatchObject({ state: 'active', plan: 'personal' });
    // The unpaid invoice is already on the screen, without waiting for a notification
    expect(ov.invoices!.map((i) => i.status).sort()).toEqual(['open', 'paid']);
    expect(b.charged(customer)).toBe(1_980);

    await b.fake.payOnInvoicePage(failed.details.payUrl);
    await b.runJobs();
    expect(await b.state(o.org.id)).toMatchObject({ state: 'active', plan: 'team' });
    expect(b.charged(customer)).toBeGreaterThan(7_900);
    expect(await b.mails(o.user.email, 'billing.plan_changed')).toHaveLength(1);
  });

  it('charges another card only when the change is confirmed again', async () => {
    const o = await owner('別のカードで変更');
    const { customer } = await b.subscribe(o, 'personal');
    b.fake.setCardFails(customer, true);
    await expect(changePlan(o.ctx, { plan: 'team' })).rejects.toMatchObject({
      code: 'plan_change_payment_failed',
    });
    // The contract itself is paid, so a new card is no order to pay for the higher plan
    await b.fake.updateCard(customer);
    await b.runJobs();
    expect(await b.state(o.org.id)).toMatchObject({ state: 'active', plan: 'personal' });
    expect(b.charged(customer)).toBe(1_980);
    expect((await changePlan(o.ctx, { plan: 'team' })).account.plan).toBe('team');
    await b.runJobs();
    // The first attempt cannot be paid a second time
    expect((await invoicesOf(o)).map((i) => i.status).sort()).toEqual(['paid', 'paid', 'void']);
  });

  it('works on the state at Stripe, not on a state that is behind', async () => {
    const o = await owner('遅れた通知');
    const { subscriptionId, customer } = await b.subscribe(o, 'personal');
    // The owner is already on Team at Stripe, and our copy does not know it yet
    b.fake.setHold(true);
    await changePlan(o.ctx, { plan: 'team' });
    await setAccount(o, { plan: 'personal' });
    const paid = b.charged(customer);
    expect((await changePlan(o.ctx, { plan: 'team' })).account.plan).toBe('team');
    expect(b.charged(customer)).toBe(paid);
    // Canceled in the Dashboard a moment ago
    await b.fake.cancelInDashboard(subscriptionId);
    await expect(changePlan(o.ctx, { plan: 'team', interval: 'year' })).rejects.toMatchObject({
      code: 'cancel_scheduled',
    });
    await b.fake.flush();
    b.fake.setHold(false);
    await b.runJobs();
    expect((await b.state(o.org.id)).state).toBe('canceling');
  });

  it('keeps a plan that was sold at a price we no longer list', async () => {
    const o = await owner('旧い料金の契約');
    const old = b.fake.newPrice({
      product: b.fake.prices.get(FAKE_PRICES.team.month)!.product,
      unit_amount: 6_980,
      interval: 'month',
    });
    const { customer } = await b.subscribe(o, 'team');
    const sub = b.fake.subscriptions.get((await b.account(o.org.id)).stripeSubscriptionId!)!;
    sub.items.data[0].price = structuredClone(old);
    expect((await reconcileBilling(db, { orgId: o.org.id })).mismatched).toMatchObject([
      { changed: ['stripePriceId'] },
    ]);
    expect(await b.state(o.org.id)).toMatchObject({ plan: 'team', interval: 'month' });
    // A lower plan still counts as lower
    expect((await previewPlanChange(o.ctx, { plan: 'personal' }))!.mode).toBe('period_end');
    expect(b.charged(customer)).toBe(7_980);
  });

  it('knows the plan and the amount of a contract at a price that is no longer listed', async () => {
    const team = b.fake.prices.get(FAKE_PRICES.team.month)!;
    const sync = async (o: Owner) => {
      await reconcileBilling(db, { orgId: o.org.id });
      return b.state(o.org.id);
    };
    // Changed in the Dashboard, which leaves the metadata as it was
    const changed = await owner('画面で変えた契約');
    const first = await b.subscribe(changed, 'personal');
    const sub = b.fake.subscriptions.get(first.subscriptionId)!;
    sub.items.data[0].price = structuredClone(team);
    expect(await sync(changed)).toMatchObject({ plan: 'team' });
    expect(sub.metadata.plan).toBe('personal');
    // Later the price is replaced for new customers. This contract keeps the old one, and its plan
    const next = b.fake.newPrice({ product: team.product, unit_amount: 8_980, interval: 'month' });
    b.configure({ STRIPE_PRICE_TEAM_MONTHLY: next.id });
    team.active = false;
    try {
      expect(await sync(changed)).toMatchObject({ plan: 'team', interval: 'month' });
      // The screen shows what the contract costs, not what a new one would cost
      const shown = async (o: Owner) =>
        (await getBillingOverview(o.ctx)).plans.find((p) => p.key === 'team')!.prices!.month;
      expect(await shown(changed)).toMatchObject({ state: 'available', amount: 7_980 });
      expect(await shown(await owner('新しい料金の組織'))).toMatchObject({
        state: 'available',
        amount: 8_980,
      });
    } finally {
      team.active = true;
      b.configure(b.settings);
    }

    // A special price for the product that `billing setup` creates for the plan
    const special = await owner('特別な料金の契約');
    const second = await b.subscribe(special, 'personal');
    b.fake.subscriptions.get(second.subscriptionId)!.items.data[0].price = structuredClone(
      b.fake.newPrice({
        product: STRIPE_PRODUCTS.team.id,
        unit_amount: 5_980,
        interval: 'month',
      }),
    );
    expect(await sync(special)).toMatchObject({ plan: 'team', interval: 'month' });
  });

  it('still shows a scheduled change after its price was replaced, and lets the owner withdraw it', async () => {
    const o = await owner('予約の後に変わった料金');
    await b.subscribe(o, 'team');
    await changePlan(o.ctx, { plan: 'personal' });
    const { product } = b.fake.prices.get(FAKE_PRICES.personal.month)!;
    const next = b.fake.newPrice({ product, unit_amount: 2_180, interval: 'month' });
    b.configure({ STRIPE_PRICE_PERSONAL_MONTHLY: next.id });
    try {
      await reconcileBilling(db, { orgId: o.org.id });
      const scheduled = (await getBillingOverview(o.ctx)).account.scheduled;
      expect(scheduled).toMatchObject({ plan: 'personal', interval: 'month' });
      expect((await withdrawPlanChange(o.ctx)).account).toMatchObject({
        plan: 'team',
        scheduled: null,
      });
    } finally {
      b.configure(b.settings);
    }
  });

  it('refuses changes without a running contract and by people who are not the owner', async () => {
    const o = await owner('契約なし');
    for (const f of [previewPlanChange, changePlan])
      await expect(f(o.ctx, { plan: 'team' })).rejects.toMatchObject({ code: 'not_subscribed' });
    await expect(setCancellation(o.ctx, true)).rejects.toMatchObject({ code: 'not_subscribed' });
    await expect(continueOnFree(o.ctx)).rejects.toMatchObject({ code: 'not_ended' });
    const admin = { ...o.ctx, role: 'admin' as const };
    for (const f of [
      () => previewPlanChange(admin, { plan: 'team' }),
      () => changePlan(admin, { plan: 'team' }),
      () => withdrawPlanChange(admin),
      () => continueOnFree(admin),
      () => createPortalSession(admin),
    ])
      await expect(f()).rejects.toMatchObject({ status: 403 });
  });
});

describe('cancellation', () => {
  it('drops a scheduled change first, and can be undone', async () => {
    const o = await owner('予約と解約');
    const { subscriptionId } = await b.subscribe(o, 'team');
    await changePlan(o.ctx, { plan: 'personal' });
    const ov = await setCancellation(o.ctx, true, { continueFree: true });
    expect(ov.account).toMatchObject({ state: 'canceling', scheduled: null, freeAfterEnd: true });
    await expect(changePlan(o.ctx, { plan: 'personal' })).rejects.toMatchObject({
      code: 'cancel_scheduled',
    });
    const back = await setCancellation(o.ctx, false);
    expect(back.account).toMatchObject({ state: 'active', plan: 'team', freeAfterEnd: false });
    // Not "the change was withdrawn": the cancellation says so already
    expect(await b.mails(o.user.email, 'billing.plan_change_withdrawn')).toHaveLength(0);
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect(await b.state(o.org.id)).toMatchObject({ state: 'active', plan: 'team' });
  });

  it('undoes a cancellation made in the Stripe Dashboard', async () => {
    const o = await owner('管理画面での解約');
    const { subscriptionId } = await b.subscribe(o, 'personal');
    await b.fake.cancelInDashboard(subscriptionId);
    await b.runJobs();
    expect(b.fake.subscriptions.get(subscriptionId)!.cancel_at_period_end).toBe(false);
    expect(await b.state(o.org.id)).toMatchObject({ state: 'canceling' });
    const [mail] = await b.mails(o.user.email, 'billing.cancel_scheduled');
    // Nobody chose Free there, so the mail announces the end of the sites
    expect(mail!.bodyText).toContain('公開サイトの表示を止め');
    const ov = await setCancellation(o.ctx, false);
    expect(ov.account.state).toBe('active');
    expect(b.fake.subscriptions.get(subscriptionId)!.cancel_at).toBeNull();
  });

  it('continues on Free at the end if the owner chose it and the usage fits', async () => {
    const o = await owner('Free で続ける');
    const { subscriptionId } = await b.subscribe(o, 'team');
    await createSite(o.ctx, { name: '残すサイト' });
    await setCancellation(o.ctx, true, { continueFree: true });
    const [scheduled] = await b.mails(o.user.email, 'billing.cancel_scheduled');
    expect(scheduled!.bodyText).toContain('契約が終わるとFreeプランに移ります');
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect(await b.state(o.org.id)).toMatchObject({
      state: 'free',
      plan: 'free',
      interval: null,
      canGrow: true,
      readOnly: false,
      servesPublicSites: true,
      endedAt: null,
      purgeAfter: null,
    });
    expect(await purgeJobs(o)).toEqual([]);
    expect(await b.mails(o.user.email, 'billing.continued_free')).toHaveLength(1);
    expect(await b.mails(o.user.email, 'billing.contract_ended')).toHaveLength(0);
    // Entries of the time with the audit log stay readable (services/audit-log.ts)
    expect((await b.state(o.org.id)).auditLogUntil).not.toBeNull();
    // The ended subscription does not turn Free into an ended contract later
    expect((await reconcileBilling(db, { orgId: o.org.id })).mismatched).toEqual([]);
    expect((await b.state(o.org.id)).state).toBe('free');
    // And a new contract is possible
    await b.subscribe(o, 'personal');
    expect(await b.state(o.org.id)).toMatchObject({ state: 'active', plan: 'personal' });
  });

  it('refuses Free while the usage exceeds it, and ends the contract if it does so at the end', async () => {
    const o = await owner('Free に収まらない');
    const { subscriptionId } = await b.subscribe(o, 'personal');
    await setCancellation(o.ctx, true, { continueFree: true });
    for (let i = 0; i < 2; i++) await createSite(o.ctx, { name: `サイト${i}` });
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect(await b.state(o.org.id)).toMatchObject({ state: 'ended', servesPublicSites: false });
    expect(await purgeJobs(o)).toHaveLength(1);
    const [mail] = await b.mails(o.user.email, 'billing.contract_ended');
    expect(mail!.bodyText).toContain(
      '利用量がFreeの上限を超えていたため、Freeプランに移れませんでした：サイト2件（上限1件）',
    );
    await expect(continueOnFree(o.ctx)).rejects.toMatchObject({
      code: 'over_plan_limits',
      details: { plan: 'free', over: [{ limit: 'sites', current: 2, max: 1 }] },
    });

    const p = await owner('最初から収まらない');
    await b.subscribe(p, 'personal');
    for (let i = 0; i < 2; i++) await createSite(p.ctx, { name: `サイト${i}` });
    await expect(setCancellation(p.ctx, true, { continueFree: true })).rejects.toMatchObject({
      code: 'over_plan_limits',
    });
    expect((await b.state(p.org.id)).state).toBe('active');
    expect((await setCancellation(p.ctx, true)).account.freeAfterEnd).toBe(false);
  });

  it('changes what happens after the end without touching the subscription', async () => {
    const o = await owner('終わった後の扱い');
    await b.subscribe(o, 'personal');
    await setCancellation(o.ctx, true);
    const calls = b.fake.apiCalls.filter((c) => c.method === 'POST').length;
    expect((await setCancellation(o.ctx, true, { continueFree: true })).account).toMatchObject({
      state: 'canceling',
      freeAfterEnd: true,
    });
    // Without a choice nothing changes
    expect((await setCancellation(o.ctx, true)).account.freeAfterEnd).toBe(true);
    expect(b.fake.apiCalls.filter((c) => c.method === 'POST')).toHaveLength(calls);
    expect(await auditOf(o, 'billing.after_end_changed')).toHaveLength(1);
    expect(await b.mails(o.user.email, 'billing.cancel_scheduled')).toHaveLength(1);
  });

  /** An organization on Personal whose last renewals were not paid */
  async function unpaid(orgName: string, renewals: number) {
    const o = await owner(orgName);
    const s = await b.subscribe(o, 'personal');
    b.fake.setCardFails(s.customer, true);
    for (let i = 0; i < renewals; i++) await b.fake.advance(s.subscriptionId);
    await b.runJobs();
    return { o, ...s };
  }

  it.each([
    ['past_due', 1],
    ['restricted', 2],
  ] as const)('can be withdrawn while a payment is open (%s)', async (state, renewals) => {
    const { o, subscriptionId } = await unpaid('未払いの間の解約', renewals);
    expect((await setCancellation(o.ctx, true)).account).toMatchObject({
      state,
      cancelAtPeriodEnd: true,
    });
    const [mail] = await b.mails(o.user.email, 'billing.cancel_scheduled');
    expect(mail!.bodyText).toContain('に契約が終わります');
    expect(mail!.bodyText).toContain('解約しても、お支払いの済んでいない請求は残ります');
    expect(mail!.bodyText).not.toContain('今のプランで利用できます');
    // Once more changes only what happens afterwards
    const calls = b.fake.apiCalls.filter((c) => c.method === 'POST').length;
    const after = await setCancellation(o.ctx, true, { continueFree: true });
    expect(after.account).toMatchObject({ state, cancelAtPeriodEnd: true, freeAfterEnd: true });
    expect(b.fake.apiCalls.filter((c) => c.method === 'POST')).toHaveLength(calls);
    expect(await b.mails(o.user.email, 'billing.cancel_scheduled')).toHaveLength(1);

    expect((await setCancellation(o.ctx, false)).account).toMatchObject({
      state,
      cancelAtPeriodEnd: false,
      freeAfterEnd: false,
    });
    expect(b.fake.subscriptions.get(subscriptionId)!.cancel_at_period_end).toBe(false);
    expect(await b.mails(o.user.email, 'billing.cancel_withdrawn')).toHaveLength(1);
    await expect(setCancellation(o.ctx, false)).rejects.toMatchObject({ code: 'not_canceling' });
  });

  it('stands when the open invoice is paid afterwards', async () => {
    const { o, customer, subscriptionId } = await unpaid('解約の後の支払い', 1);
    await setCancellation(o.ctx, true);
    await b.fake.updateCard(customer);
    await b.runJobs();
    const e = await b.state(o.org.id);
    expect(e.state).toBe('canceling');
    // Announced when it was scheduled. The payment changes nothing about it, and the mail says so
    expect(await b.mails(o.user.email, 'billing.cancel_scheduled')).toHaveLength(1);
    const [paid] = await b.mails(o.user.email, 'billing.payment_recovered');
    const day = e.periodEnd!.toLocaleDateString('ja-JP', {
      dateStyle: 'long',
      timeZone: 'Asia/Tokyo',
    });
    expect(paid!.bodyText).toContain(`解約の予約はそのままです。${day}に契約が終わります。`);
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect((await b.state(o.org.id)).state).toBe('ended');
  });

  it('shows Free as it is offered, also to an organization whose contract has ended', async () => {
    const o = await owner('Free の表示');
    const freeCard = (v: Awaited<ReturnType<typeof getBillingOverview>>) =>
      v.plans.find((p) => p.key === 'free')!.limits;
    // Nobody has an allowance here (D-13), so there is no AI to promise and none to use
    const none = await getBillingOverview(o.ctx);
    expect(none.account.limits.aiMonthlyBudgetYen).toBe(0);
    expect(freeCard(none)).toEqual({ ...PLANS.free.limits, aiMonthlyBudgetYen: 0 });
    b.configure({ AI_FREE_ALLOWANCE_YEN: '100' });
    try {
      const free = await getBillingOverview(o.ctx);
      expect(free.account.limits).toEqual(PLANS.free.limits);
      expect(freeCard(free)).toEqual(PLANS.free.limits);
      // A running contract: its own row for the organization, the Free card unchanged
      await b.subscribe(o, 'personal');
      const paid = await getBillingOverview(o.ctx);
      expect(paid.account.limits).toEqual(PLANS.personal.limits);
      expect(freeCard(paid)).toEqual(PLANS.free.limits);
      // Ended: the organization can use no AI, but Free still includes it
      await setAccount(o, { subscriptionStatus: 'canceled', endedAt: new Date() });
      const ended = await getBillingOverview(o.ctx);
      expect(ended.account).toMatchObject({ state: 'ended', limits: { aiMonthlyBudgetYen: 0 } });
      expect(freeCard(ended)).toEqual(PLANS.free.limits);
    } finally {
      b.configure({ AI_FREE_ALLOWANCE_YEN: undefined });
    }
  });

  it('lets an ended contract continue on Free until its data is deleted', async () => {
    const o = await owner('終了の後に Free');
    const { subscriptionId } = await b.subscribe(o, 'personal');
    await setCancellation(o.ctx, true);
    await b.fake.advance(subscriptionId);
    await b.runJobs();
    expect((await b.state(o.org.id)).state).toBe('ended');
    const ov = await continueOnFree(o.ctx);
    expect(ov.account).toMatchObject({ state: 'free', readOnly: false, purgeAfter: null });
    expect(await b.mails(o.user.email, 'billing.continued_free')).toHaveLength(1);
    expect(await auditOf(o, 'billing.continued_free')).toHaveLength(1);

    const late = await owner('削除の時刻の後');
    const s = await b.subscribe(late, 'personal');
    await setCancellation(late.ctx, true);
    await b.fake.advance(s.subscriptionId);
    await b.runJobs();
    // The planned time has come: the deletion may already be running
    await setAccount(late, { purgeAfter: new Date(Date.now() - 1000) });
    await expect(continueOnFree(late.ctx)).rejects.toMatchObject({ code: 'contract_purged' });
  });
});

describe('Stripe in trouble', () => {
  it('refunds and cancels a duplicate purchase completely, even if the refund fails at first', async () => {
    const o = await owner('返金の失敗');
    const { subscriptionId, customer } = await b.subscribe(o, 'personal');
    b.fake.failNextApiCalls(2, 500, /^POST \/v1\/refunds$/);
    const dup = await b.fake.createSubscriptionDirect(customer, FAKE_PRICES.personal.month, {
      org_id: o.org.id,
      plan: 'personal',
    });
    await b.runJobs();
    await b.runJobs();
    expect(b.fake.subscriptions.get(dup.id)!.status).toBe('canceled');
    expect(b.charged(customer)).toBe(1_980);
    expect(b.fake.refunds.filter((r) => r.amount === 1_980)).toHaveLength(1);
    expect((await b.account(o.org.id)).stripeSubscriptionId).toBe(subscriptionId);
    expect(await b.mails(o.user.email, 'billing.duplicate_canceled')).toHaveLength(1);
    const [refunded] = (await invoicesOf(o)).filter((i) => i.stripeSubscriptionId === dup.id);
    expect(refunded!.refundedAmount).toBe(1_980);
  });

  it('continues a half finished schedule instead of making a second one', async () => {
    const o = await owner('予約の途中の失敗');
    await b.subscribe(o, 'team');
    b.fake.failNextApiCalls(2, 500, /^POST \/v1\/subscription_schedules\/sub_sched_/);
    const requestId = randomUUID();
    await expect(changePlan(o.ctx, { plan: 'personal', requestId })).rejects.toMatchObject({
      status: 502,
      code: 'billing_provider_error',
    });
    expect((await b.account(o.org.id)).scheduledPlan).toBeNull();
    const ov = await changePlan(o.ctx, { plan: 'personal', requestId });
    expect(ov.account.scheduled).toMatchObject({ plan: 'personal' });
    const { stripeSubscriptionId } = await b.account(o.org.id);
    const mine = [...b.fake.schedules.values()].filter(
      (s) => s.subscription === stripeSubscriptionId,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]!.phases).toHaveLength(2);
  });
});

describe('customer portal', () => {
  it('opens in the language of the owner, with our configuration if one is set', async () => {
    const o = await owner('支払い方法の画面');
    await expect(createPortalSession(o.ctx)).rejects.toMatchObject({ code: 'no_payment_account' });
    await b.subscribe(o, 'personal');
    const { url } = await createPortalSession({ ...o.ctx, locale: 'ko' });
    expect(url).toContain('/portal/');
    const last = () =>
      b.fake.apiCalls.filter((c) => c.path === '/v1/billing_portal/sessions').at(-1);
    expect(last()!.params).toMatchObject({
      locale: 'ko',
      return_url: `http://127.0.0.1:3999/app/${o.org.slug}/billing?portal=return`,
    });
    expect(last()!.params.configuration).toBeUndefined();
    const c = b.fake.newPortalConfiguration();
    b.configure({ STRIPE_PORTAL_CONFIGURATION: c.id });
    await createPortalSession(o.ctx);
    expect(last()!.params).toMatchObject({ locale: 'ja', configuration: c.id });
    b.configure({ STRIPE_PORTAL_CONFIGURATION: undefined });
  });
});
