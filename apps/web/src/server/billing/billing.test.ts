import http from 'node:http';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createOwner, PNG_1x1 } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { FAKE_PRICES, FakeStripe } from '../../../test/fake-stripe';
import { resetConfigForTests } from '../config';
import {
  auditEvents,
  billingAccounts,
  billingEvents,
  billingInvoices,
  emailOutbox,
  assetVersions,
  jobs,
} from '../db/schema';
import { withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import {
  BILLING_EVENT_JOB,
  billingEventHandler,
  changePlan,
  confirmCheckout,
  getBillingOverview,
  grantManualPlan,
  receiveStripeEvent,
  reconcileBilling,
  setCancellation,
  startCheckout,
  scheduleDailyReconcile,
  type IncomingEvent,
} from '../services/billing';
import { requestAiRun } from '../services/ai';
import { deleteAsset, uploadAsset } from '../services/assets';
import { resolveOrgContext } from '../services/context';
import { addDomain } from '../services/domains';
import { inviteMember, revokeInvitation } from '../services/members';
import { requestPublish } from '../services/publications';
import { applyEdit, createSite, getDraft, newSiteState, updateSite } from '../services/sites';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import { computeEntitlements, loadEntitlements } from './entitlements';
import { resetPriceCacheForTests } from './prices';
import { verifyStripeSignature } from './stripe';

const { db, close } = testDb();
const SECRET = 'whsec_test_billing_0123456789';

let fake: FakeStripe;
let receiver: http.Server;

/** アプリの Webhook と同じ手順（署名の検証 → 記録とジョブの登録）で受ける */
async function startReceiver(): Promise<string> {
  receiver = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', async () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const v = verifyStripeSignature(raw, req.headers['stripe-signature'] as string, SECRET);
      if (!v.ok) {
        res.writeHead(400).end(v.reason);
        return;
      }
      try {
        const r = await receiveStripeEvent(db, JSON.parse(raw) as IncomingEvent);
        res.writeHead(200).end(JSON.stringify(r));
      } catch (err) {
        res.writeHead(500).end(String(err));
      }
    });
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(receiver.address() as { port: number }).port}/webhook`;
}

beforeAll(async () => {
  const url = await startReceiver();
  fake = new FakeStripe({ url, secret: SECRET });
  const base = await fake.start();
  Object.assign(process.env, {
    BILLING_DRIVER: 'stripe',
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_WEBHOOK_SECRET: SECRET,
    STRIPE_PRICE_PERSONAL_MONTHLY: FAKE_PRICES.personal.month,
    STRIPE_PRICE_PERSONAL_YEARLY: FAKE_PRICES.personal.year,
    STRIPE_PRICE_TEAM_MONTHLY: FAKE_PRICES.team.month,
    STRIPE_PRICE_TEAM_YEARLY: FAKE_PRICES.team.year,
    STRIPE_API_BASE: base,
    APP_BASE_URL: 'http://127.0.0.1:3999',
  });
  resetConfigForTests();
  resetPriceCacheForTests();
});

afterAll(async () => {
  for (const k of [
    'BILLING_DRIVER',
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'STRIPE_PRICE_PERSONAL_MONTHLY',
    'STRIPE_PRICE_PERSONAL_YEARLY',
    'STRIPE_PRICE_TEAM_MONTHLY',
    'STRIPE_PRICE_TEAM_YEARLY',
    'STRIPE_API_BASE',
    'APP_BASE_URL',
  ])
    delete process.env[k];
  resetConfigForTests();
  await fake.stop();
  await new Promise<void>((r) => receiver.close(() => r()));
  await close();
});

/** 届いた通知のジョブを流す */
async function runBillingJobs() {
  await db.execute(
    sql`update jobs set run_at = now() where status = 'queued' and type = ${BILLING_EVENT_JOB}`,
  );
  const w = new JobWorker({ db, handlers: [billingEventHandler], leaseMs: 10_000 });
  let n = 0;
  while (await w.runOnce()) n++;
  return n;
}

async function account(orgId: string) {
  const [a] = await withSystem(db, (tx) =>
    tx.select().from(billingAccounts).where(eq(billingAccounts.orgId, orgId)),
  );
  return a!;
}

async function state(orgId: string, now?: Date) {
  return withSystem(db, (tx) => loadEntitlements(tx, orgId, undefined, now));
}

async function mailsTo(email: string, kind: string) {
  return withSystem(db, (tx) =>
    tx
      .select()
      .from(emailOutbox)
      .where(and(eq(emailOutbox.toAddress, email), eq(emailOutbox.kind, kind))),
  );
}

/** 申し込んで支払いまで済ませる */
async function subscribe(
  owner: Awaited<ReturnType<typeof createOwner>>,
  plan: 'personal' | 'team',
) {
  const ctx = { ...owner.ctx, userEmail: owner.user.email };
  const { url } = await startCheckout(ctx, { plan });
  const sessionId = url.split('/').at(-1)!;
  const r = await fake.completeCheckout(sessionId);
  expect(r.ok).toBe(true);
  await runBillingJobs();
  return { sessionId, subscriptionId: (await account(owner.org.id)).stripeSubscriptionId! };
}

describe('契約の状態の判定', () => {
  const base = {
    driver: 'stripe' as const,
    graceDays: 7,
    defaultAiBudgetYen: 3000,
  };
  const row = (over: Record<string, unknown>) =>
    ({
      orgId: 'x',
      source: 'stripe',
      plan: 'personal',
      subscriptionStatus: 'active',
      cancelAtPeriodEnd: false,
      pastDueSince: null,
      endedAt: null,
      purgeAfter: null,
      purgedAt: null,
      currentPeriodEnd: null,
      ...over,
    }) as never;

  it('契約を管理しない配備は制限なし、行がなければ無料プラン', () => {
    expect(computeEntitlements(null, { ...base, driver: 'none' }).state).toBe('unmanaged');
    const free = computeEntitlements(null, base);
    expect(free.state).toBe('free');
    expect(free.limits.sites).toBe(1);
  });

  it('未払いは猶予の間は今のプラン、過ぎたら公開・AI・追加を止める（配信は続ける）', () => {
    const since = new Date('2026-12-01T00:00:00Z');
    const a = row({ subscriptionStatus: 'past_due', pastDueSince: since });
    const during = computeEntitlements(a, { ...base, now: new Date('2026-12-05T00:00:00Z') });
    expect(during).toMatchObject({ state: 'past_due', canGrow: true, plan: 'personal' });
    expect(during.graceUntil?.toISOString()).toBe('2026-12-08T00:00:00.000Z');
    const after = computeEntitlements(a, { ...base, now: new Date('2026-12-09T00:00:00Z') });
    expect(after).toMatchObject({
      state: 'restricted',
      canGrow: false,
      servesPublicSites: true,
      readOnly: false,
    });
  });

  it('契約の終了後は配信を止め、閲覧のみ。AI の上限は 0', () => {
    const e = computeEntitlements(
      row({ subscriptionStatus: 'canceled', endedAt: new Date(), purgeAfter: new Date() }),
      base,
    );
    expect(e).toMatchObject({ state: 'ended', readOnly: true, servesPublicSites: false });
    expect(e.limits.aiMonthlyBudgetYen).toBe(0);
  });

  it('組織ごとの AI 上限の個別設定はプランの値より優先する', () => {
    expect(
      computeEntitlements(row({}), { ...base, aiBudgetOverrideYen: 123 }).limits.aiMonthlyBudgetYen,
    ).toBe(123);
  });
});

describe('申込・変更・解約（試験用の決済サービス）', () => {
  beforeEach(() => {
    fake.setHold(false);
  });

  it('申込：決済画面は組織に1つだけ。支払いの通知で契約中になり、請求書と通知メールが1件ずつ', async () => {
    const owner = await createOwner(db, { orgName: '申込の試験' });
    const ctx = { ...owner.ctx, userEmail: owner.user.email };
    const first = await startCheckout(ctx, { plan: 'personal' });
    const again = await startCheckout(ctx, { plan: 'personal' });
    expect(again).toEqual({ url: first.url, reused: true });
    // 別のプランを選び直すと前の決済画面は使えなくなる
    const other = await startCheckout(ctx, { plan: 'team' });
    expect(other.url).not.toBe(first.url);
    expect(fake.sessions.get(first.url.split('/').at(-1)!)!.status).toBe('expired');

    const sessionId = other.url.split('/').at(-1)!;
    expect((await fake.completeCheckout(sessionId)).ok).toBe(true);
    await runBillingJobs();
    const e = await state(owner.org.id);
    expect(e).toMatchObject({ state: 'active', plan: 'team' });
    const a = await account(owner.org.id);
    expect(a.checkoutSessionId).toBeNull();
    const overview = await getBillingOverview(owner.ctx);
    expect(overview.invoices).toHaveLength(1);
    expect(overview.invoices![0]).toMatchObject({ status: 'paid', total: 7980 });
    expect(overview.plans.find((p) => p.key === 'team')?.prices?.month).toMatchObject({
      state: 'available',
      amount: 7980,
      currency: 'jpy',
      taxBehavior: 'inclusive',
    });
    expect(await mailsTo(owner.user.email, 'billing.subscribed')).toHaveLength(1);

    // 決済画面から戻ったときの取り直しは何も変えない
    await confirmCheckout(owner.ctx, sessionId);
    expect(await mailsTo(owner.user.email, 'billing.subscribed')).toHaveLength(1);
    // 契約中はもう申し込めない
    await expect(startCheckout(ctx, { plan: 'personal' })).rejects.toMatchObject({
      code: 'already_subscribed',
    });
  });

  it('通知の重複：同じイベントを何度受けても処理は1回、請求書・メールは増えない', async () => {
    const owner = await createOwner(db, { orgName: '重複通知の試験' });
    await subscribe(owner, 'personal');
    // 申込で届いた3件（決済の完了・契約の作成・支払い）
    const mine = fake.events.slice(-3);
    await fake.resend(mine.map((e) => e.id));
    await fake.resend(mine.map((e) => e.id));
    const ran = await runBillingJobs();
    expect(ran).toBe(0);
    const rows = await withSystem(db, (tx) =>
      tx
        .select()
        .from(billingEvents)
        .where(sql`${billingEvents.id} in ${mine.map((e) => e.id)}`),
    );
    expect(rows.every((r) => r.deliveries === 3)).toBe(true);
    expect(rows.every((r) => r.status === 'processed' || r.status === 'ignored')).toBe(true);
    const invoices = await withSystem(db, (tx) =>
      tx.select().from(billingInvoices).where(eq(billingInvoices.orgId, owner.org.id)),
    );
    expect(invoices).toHaveLength(1);
    expect(await mailsTo(owner.user.email, 'billing.subscribed')).toHaveLength(1);
  });

  it('順序の逆転：保留した通知を逆順に届けても、最後は決済サービスの最新の状態になる', async () => {
    const owner = await createOwner(db, { orgName: '順序の試験' });
    const { subscriptionId } = await subscribe(owner, 'personal');
    fake.setHold(true);
    // 決済サービスの管理画面での操作を再現（解約の予約 → 取り消し → 再び予約）
    const client = (await import('./stripe')).StripeClient;
    const c = new client({ secretKey: 'sk_test_fake', apiBase: fake.url });
    await c.setCancelAtPeriodEnd(subscriptionId, true, 'k1');
    await c.setCancelAtPeriodEnd(subscriptionId, false, 'k2');
    await c.setCancelAtPeriodEnd(subscriptionId, true, 'k3');
    const delivered = await fake.flush('reverse');
    expect(delivered).toHaveLength(3);
    await runBillingJobs();
    const a = await account(owner.org.id);
    expect(a.cancelAtPeriodEnd).toBe(true);
    expect((await state(owner.org.id)).state).toBe('canceling');
    expect(await mailsTo(owner.user.email, 'billing.cancel_scheduled')).toHaveLength(1);
  });

  it('支払いの失敗：猶予の間は使え、期限後は制限。支払い方法の更新で元に戻る', async () => {
    const owner = await createOwner(db, { orgName: '支払い失敗の試験' });
    const { subscriptionId } = await subscribe(owner, 'personal');
    const customer = (await account(owner.org.id)).stripeCustomerId!;
    fake.setCardFails(customer, true);
    await fake.advance(subscriptionId);
    await runBillingJobs();
    const e = await state(owner.org.id);
    expect(e).toMatchObject({ state: 'past_due', canGrow: true });
    expect(await mailsTo(owner.user.email, 'billing.payment_failed')).toHaveLength(1);
    const later = await state(owner.org.id, new Date(Date.now() + 8 * 86_400_000));
    expect(later).toMatchObject({ state: 'restricted', canGrow: false, servesPublicSites: true });
    // 猶予の期限の通知が予定されている
    const [grace] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(jobs)
        .where(and(eq(jobs.type, 'billing.notice'), eq(jobs.orgId, owner.org.id))),
    );
    expect(grace?.payload).toMatchObject({ kind: 'grace_ended' });
    // 未払いの間はプランを変更できない
    await expect(changePlan(owner.ctx, { plan: 'team' })).rejects.toMatchObject({
      code: 'payment_required',
    });

    await fake.updateCard(customer);
    await runBillingJobs();
    expect((await state(owner.org.id)).state).toBe('active');
    expect((await account(owner.org.id)).pastDueSince).toBeNull();
    expect(await mailsTo(owner.user.email, 'billing.payment_recovered')).toHaveLength(1);
    const invoices = await withSystem(db, (tx) =>
      tx.select().from(billingInvoices).where(eq(billingInvoices.orgId, owner.org.id)),
    );
    expect(invoices.map((i) => i.status).sort()).toEqual(['paid', 'paid']);
  });

  it('プランの変更：上位は日割りで請求、下位は今の利用量が収まるときだけ', async () => {
    const owner = await createOwner(db, { orgName: 'プラン変更の試験' });
    await subscribe(owner, 'personal');
    const ov = await changePlan(owner.ctx, { plan: 'team' });
    expect(ov.account).toMatchObject({ state: 'active', plan: 'team' });
    expect(await mailsTo(owner.user.email, 'billing.plan_changed')).toHaveLength(1);
    // 同じ依頼の再送は変更・請求を増やさない
    await changePlan(owner.ctx, { plan: 'team', requestId: 'same-request-1' });
    for (let i = 0; i < 4; i++) await createSite(owner.ctx, { name: `サイト${i}` });
    await expect(changePlan(owner.ctx, { plan: 'personal' })).rejects.toMatchObject({
      code: 'over_plan_limits',
    });
    expect((await state(owner.org.id)).plan).toBe('team');
    await runBillingJobs();
    const invoices = await withSystem(db, (tx) =>
      tx.select().from(billingInvoices).where(eq(billingInvoices.orgId, owner.org.id)),
    );
    expect(invoices.map((i) => i.billingReason).sort()).toEqual([
      'subscription_create',
      'subscription_update',
    ]);
  });

  it('二重の申込：後から来た契約を取り消して返金し、今の契約は続く', async () => {
    const owner = await createOwner(db, { orgName: '二重申込の試験' });
    const { subscriptionId } = await subscribe(owner, 'personal');
    const customer = (await account(owner.org.id)).stripeCustomerId!;
    const dup = await fake.createSubscriptionDirect(customer, FAKE_PRICES.personal.month, {
      org_id: owner.org.id,
      plan: 'personal',
    });
    await runBillingJobs();
    expect(fake.subscriptions.get(dup.id)!.status).toBe('canceled');
    expect((await account(owner.org.id)).stripeSubscriptionId).toBe(subscriptionId);
    expect((await state(owner.org.id)).state).toBe('active');
    const charges = fake.charges.filter((c) => c.customer === customer);
    expect(charges.reduce((s, c) => s + c.amount - c.refunded, 0)).toBe(1980);
    const audit = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.orgId, owner.org.id),
            eq(auditEvents.action, 'billing.duplicate_canceled'),
          ),
        ),
    );
    expect(audit).toHaveLength(1);
    expect(await mailsTo(owner.user.email, 'billing.duplicate_canceled')).toHaveLength(1);
  });

  it('期間の終わりで解約：取り消せる。終了したら配信を止め、保持期間の後の削除を予定する', async () => {
    const owner = await createOwner(db, { orgName: '解約の試験' });
    const { subscriptionId } = await subscribe(owner, 'personal');
    await setCancellation(owner.ctx, true);
    expect((await state(owner.org.id)).state).toBe('canceling');
    await setCancellation(owner.ctx, false);
    expect((await state(owner.org.id)).state).toBe('active');
    expect(await mailsTo(owner.user.email, 'billing.cancel_withdrawn')).toHaveLength(1);
    await setCancellation(owner.ctx, true);
    await fake.advance(subscriptionId);
    await runBillingJobs();
    const e = await state(owner.org.id);
    expect(e).toMatchObject({ state: 'ended', readOnly: true, servesPublicSites: false });
    const a = await account(owner.org.id);
    expect(a.purgeAfter!.getTime() - a.endedAt!.getTime()).toBe(30 * 86_400_000);
    expect(await mailsTo(owner.user.email, 'billing.contract_ended')).toHaveLength(1);
    const scheduled = await withSystem(db, (tx) =>
      tx
        .select()
        .from(jobs)
        .where(and(eq(jobs.type, 'billing.purge'), eq(jobs.orgId, owner.org.id))),
    );
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.runAt.getTime()).toBe(a.purgeAfter!.getTime());
    // 契約の終了後は再度申し込める
    const again = await startCheckout(
      { ...owner.ctx, userEmail: owner.user.email },
      { plan: 'personal' },
    );
    expect((await fake.completeCheckout(again.url.split('/').at(-1)!)).ok).toBe(true);
    await runBillingJobs();
    const resumed = await account(owner.org.id);
    expect(resumed.endedAt).toBeNull();
    expect(resumed.purgeAfter).toBeNull();
    expect((await state(owner.org.id)).state).toBe('active');
  });

  it('照合：通知を取りこぼしても、照合で決済サービスの状態に直す', async () => {
    const owner = await createOwner(db, { orgName: '照合の試験' });
    const { subscriptionId } = await subscribe(owner, 'personal');
    fake.dropNextEvents(1);
    const client = (await import('./stripe')).StripeClient;
    const c = new client({ secretKey: 'sk_test_fake', apiBase: fake.url });
    await c.setCancelAtPeriodEnd(subscriptionId, true, 'drop-1');
    await runBillingJobs();
    expect((await state(owner.org.id)).state).toBe('active');
    const r = await reconcileBilling(db, { orgId: owner.org.id });
    expect(r.checked).toBe(1);
    expect(r.mismatched[0]?.changed).toContain('cancelAtPeriodEnd');
    expect((await state(owner.org.id)).state).toBe('canceling');
    // 2回目の照合では差がない
    expect((await reconcileBilling(db, { orgId: owner.org.id })).mismatched).toHaveLength(0);
  });

  it('毎日の照合：日本時間の 4:17 に1日1件だけ積む', async () => {
    const at = new Date('2031-03-01T10:00:00+09:00');
    const a = await withSystem(db, (tx) => scheduleDailyReconcile(tx, at));
    const b = await withSystem(db, (tx) => scheduleDailyReconcile(tx, at));
    expect(a!.id).toBe(b!.id);
    expect(a!.runAt.toISOString()).toBe('2031-03-01T19:17:00.000Z');
    const early = await withSystem(db, (tx) =>
      scheduleDailyReconcile(tx, new Date('2031-03-05T03:00:00+09:00')),
    );
    expect(early!.runAt.toISOString()).toBe('2031-03-04T19:17:00.000Z');
  });

  it('決済サービスの障害：通知の処理は再試行で回復し、申込は利用者に分かるエラーになる', async () => {
    const owner = await createOwner(db, { orgName: '障害の試験' });
    fake.failNextApiCalls(2, 503);
    await expect(
      startCheckout({ ...owner.ctx, userEmail: owner.user.email }, { plan: 'personal' }),
    ).rejects.toMatchObject({ code: 'billing_provider_error', status: 502 });
    const { subscriptionId } = await subscribe(owner, 'personal');
    const c = new (await import('./stripe')).StripeClient({
      secretKey: 'sk_test_fake',
      apiBase: fake.url,
    });
    await c.setCancelAtPeriodEnd(subscriptionId, true, 'outage-1');
    // 通知の処理で決済サービスの状態を取りに行くと失敗する（1回目の実行は再試行に回る）
    fake.failNextApiCalls(2, 500);
    await runBillingJobs();
    expect((await state(owner.org.id)).state).toBe('active');
    const [failedOnce] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(jobs)
        .where(
          and(
            eq(jobs.type, BILLING_EVENT_JOB),
            eq(jobs.orgId, owner.org.id),
            eq(jobs.status, 'queued'),
          ),
        ),
    );
    expect(failedOnce?.attempts).toBe(1);
    await runBillingJobs();
    expect((await state(owner.org.id)).state).toBe('canceling');
  });

  it('個別の契約（請求書払い）は運営者が設定し、決済画面からは申し込めない', async () => {
    const owner = await createOwner(db, { orgName: '個別契約の試験' });
    await grantManualPlan(db, owner.org.id, 'team', '請求書払い');
    expect(await state(owner.org.id)).toMatchObject({
      state: 'active',
      plan: 'team',
      source: 'manual',
    });
    await expect(
      startCheckout({ ...owner.ctx, userEmail: owner.user.email }, { plan: 'personal' }),
    ).rejects.toMatchObject({ code: 'manual_contract' });
  });

  it('所有者以外は申込・変更・解約できない', async () => {
    const owner = await createOwner(db, { orgName: '権限の試験' });
    const admin = { ...owner.ctx, role: 'admin' as const };
    await expect(startCheckout(admin, { plan: 'personal' })).rejects.toMatchObject({ status: 403 });
    await expect(setCancellation(admin, true)).rejects.toMatchObject({ status: 403 });
    // 閲覧はできる（所有者でないことが分かる）
    const ov = await getBillingOverview(admin);
    expect(ov.canManage).toBe(false);
  });
});

/** 契約の状態を直接作る（決済サービスを通さずに上限・制限の挙動を確かめる） */
async function setAccount(orgId: string, values: Partial<typeof billingAccounts.$inferInsert>) {
  await withSystem(db, async (tx) => {
    await tx.insert(billingAccounts).values({ orgId }).onConflictDoNothing();
    await tx.update(billingAccounts).set(values).where(eq(billingAccounts.orgId, orgId));
  });
}

describe('プランの上限と、未払い・契約の終了の制限', () => {
  it('says that no further site fits before somebody makes one', async () => {
    const owner = await createOwner(db, { orgName: 'New site' });
    expect(await newSiteState(owner.ctx)).toEqual({ first: true, full: null });
    const { site } = await createSite(owner.ctx, { name: 'One', template: 'shop' });
    expect(await newSiteState(owner.ctx)).toMatchObject({
      first: false,
      full: { limit: 'sites', max: 1 },
    });
    // Archived sites do not count
    await updateSite(owner.ctx, site.id, { archived: true });
    expect(await newSiteState(owner.ctx)).toEqual({ first: false, full: null });
    await expect(newSiteState({ ...owner.ctx, role: 'viewer' })).rejects.toMatchObject({
      status: 403,
    });
  });

  it('無料プラン：サイトは1件、独自ドメインは使えない、メンバーは招待中を含めて3人まで', async () => {
    const owner = await createOwner(db, { orgName: '無料の上限' });
    const { site } = await createSite(owner.ctx, { name: '1つ目' });
    await expect(createSite(owner.ctx, { name: '2つ目' })).rejects.toMatchObject({
      status: 402,
      code: 'plan_limit',
      details: { limit: 'sites', max: 1 },
    });
    await expect(
      addDomain(owner.ctx, site.id, { hostname: 'www.example.com' }),
    ).rejects.toMatchObject({
      code: 'plan_limit',
      message: expect.stringContaining('独自ドメインを使えません'),
    });
    await inviteMember(owner.ctx, {
      email: `a-${randomUUID().slice(0, 6)}@example.com`,
      role: 'editor',
    });
    await inviteMember(owner.ctx, {
      email: `b-${randomUUID().slice(0, 6)}@example.com`,
      role: 'viewer',
    });
    await expect(
      inviteMember(owner.ctx, {
        email: `c-${randomUUID().slice(0, 6)}@example.com`,
        role: 'viewer',
      }),
    ).rejects.toMatchObject({ code: 'plan_limit', details: { limit: 'members', max: 3 } });
    // 上位のプランにすれば追加できる
    await setAccount(owner.org.id, { plan: 'personal', subscriptionStatus: 'active' });
    await createSite(owner.ctx, { name: '2つ目' });
    await addDomain(owner.ctx, site.id, {
      hostname: `www-${randomUUID().slice(0, 6)}.example.com`,
    });
  });

  it('同時に追加しても上限を超えない', async () => {
    const owner = await createOwner(db, { orgName: '同時追加' });
    const results = await Promise.allSettled(
      [1, 2, 3].map((i) => createSite(owner.ctx, { name: `同時${i}` })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('素材の保存容量の上限を超えるアップロードは保存しない', async () => {
    const owner = await createOwner(db, { orgName: '容量の上限' });
    const first = await uploadAsset(
      owner.ctx,
      { bytes: PNG_1x1, filename: 'a.png' },
      { rights: 'owned' },
    );
    // 上限（無料 500MB）近くまで使った状態にする
    await withSystem(db, (tx) =>
      tx
        .update(assetVersions)
        .set({ size: 500 * 1024 * 1024 - 10 })
        .where(eq(assetVersions.assetId, first.asset.id)),
    );
    await expect(
      uploadAsset(owner.ctx, { bytes: PNG_1x1, filename: 'b.png' }, { rights: 'owned' }),
    ).rejects.toMatchObject({ code: 'plan_limit', details: { limit: 'storageMb', max: 500 } });
    // What the message advises works
    await deleteAsset(owner.ctx, first.asset.id);
    await uploadAsset(owner.ctx, { bytes: PNG_1x1, filename: 'b.png' }, { rights: 'owned' });
  });

  it('未払いで制限中：公開・AI・追加を断り、下書きの編集は続けられる', async () => {
    const owner = await createOwner(db, { orgName: '制限中' });
    const { site } = await createSite(owner.ctx, { name: '制限中のサイト' });
    await setAccount(owner.org.id, {
      plan: 'personal',
      subscriptionStatus: 'past_due',
      pastDueSince: new Date(Date.now() - 10 * 86_400_000),
    });
    const draft = await getDraft(owner.ctx, site.id);
    await applyEdit(owner.ctx, site.id, {
      baseRevisionId: draft.revision.id,
      ops: [{ op: 'update_meta', changes: { name: '編集はできる' } }],
    });
    const d2 = await getDraft(owner.ctx, site.id);
    await expect(
      requestPublish(owner.ctx, site.id, {
        requestId: `req_${randomUUID()}`,
        revisionId: d2.revision.id,
      }),
    ).rejects.toMatchObject({ status: 402, code: 'payment_required' });
    await expect(
      requestAiRun(owner.ctx, site.id, {
        requestId: `req_${randomUUID()}`,
        baseRevisionId: d2.revision.id,
        kind: 'edit',
        instruction: '色を青に',
      }),
    ).rejects.toMatchObject({ code: 'payment_required' });
    await expect(createSite(owner.ctx, { name: '追加' })).rejects.toMatchObject({
      code: 'payment_required',
    });
  });

  it('契約の終了後：管理画面は閲覧のみ、公開サイトは 410（公開の終了）。再開で戻る', async () => {
    const owner = await createOwner(db, { orgName: '契約終了' });
    const { site } = await createSite(owner.ctx, { name: '終了するサイト' });
    const host = `${site.subdomain}.sites.localhost`;
    const get = async () => {
      resetServeCacheForTests();
      const res = await serveSite(new Request(`http://${host}/`), host, '/', {
        db,
        storage: getStorage(),
        cacheMs: 0,
        sitesBaseDomain: 'sites.localhost',
        httpsOnly: false,
        now: Date.now,
      });
      return { status: res.status, text: await res.text() };
    };
    expect((await get()).status).toBe(404); // まだ公開していない
    await setAccount(owner.org.id, {
      plan: 'personal',
      subscriptionStatus: 'canceled',
      endedAt: new Date(),
      purgeAfter: new Date(Date.now() + 30 * 86_400_000),
    });
    const stopped = await get();
    expect(stopped.status).toBe(410);
    expect(stopped.text).toContain('公開を終了しました');
    // 訪問者には契約・支払いの事情を出さない
    expect(stopped.text).not.toMatch(/契約|支払/);

    await expect(
      resolveOrgContext(db, owner.user.id, owner.org.id, 'site.edit'),
    ).rejects.toMatchObject({
      status: 402,
      code: 'contract_ended',
    });
    const ctx = await resolveOrgContext(db, owner.user.id, owner.org.id, 'org.view');
    expect(ctx.readOnly).toBe(true);
    const draft = await getDraft(ctx, site.id); // 閲覧はできる
    await expect(
      applyEdit(ctx, site.id, {
        baseRevisionId: draft.revision.id,
        ops: [{ op: 'update_meta', changes: { name: 'x' } }],
      }),
    ).rejects.toMatchObject({ code: 'contract_ended' });
    await expect(
      inviteMember(ctx, { email: `x-${randomUUID().slice(0, 6)}@example.com`, role: 'viewer' }),
    ).rejects.toMatchObject({ code: 'contract_ended' });
    // 契約・請求の画面は見られる
    const ov = await getBillingOverview(ctx);
    expect(ov.account).toMatchObject({ state: 'ended', readOnly: true, servesPublicSites: false });

    await setAccount(owner.org.id, {
      subscriptionStatus: 'active',
      endedAt: null,
      purgeAfter: null,
    });
    expect((await get()).status).toBe(404);
    const again = await resolveOrgContext(db, owner.user.id, owner.org.id, 'site.edit');
    expect(again.readOnly).toBe(false);
  });

  it('招待を取り消せば上限の内側に戻る（招待中も人数に数える）', async () => {
    const owner = await createOwner(db, { orgName: 'メンバーの上限' });
    const invite = (tag: string) =>
      inviteMember(owner.ctx, {
        email: `${tag}-${randomUUID().slice(0, 6)}@example.com`,
        role: 'viewer',
      });
    const first = await invite('a');
    await invite('b');
    await expect(invite('c')).rejects.toMatchObject({ code: 'plan_limit' });
    await revokeInvitation(owner.ctx, first.invitation.id);
    await invite('c');
  });
});
