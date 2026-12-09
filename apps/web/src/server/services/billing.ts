/**
 * 契約・請求（M08）。
 *
 * - 申込は決済サービスの決済画面（Checkout）、支払い方法・請求書は決済サービスの管理画面（Customer Portal）で行う。
 *   カード情報はこのアプリに届かない。
 * - 決済サービスの通知（Webhook）は内容を信用せず、組織の契約の行をロックしてから最新の状態を API で取り直して反映する。
 *   同じ通知の再送・順序の逆転があっても、最後に反映されるのは決済サービスの最新の状態になる。
 * - 二重の申込は「申込中の決済画面は組織に1つ」で防ぎ、それでも有料の契約が2つできたら後から来た方を取り消して返金する。
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { can } from '../authz';
import {
  computeEntitlements,
  loadEntitlements,
  STATE_LABELS,
  type ContractState,
  type Entitlements,
} from '../billing/entitlements';
import {
  isPaidPlanKey,
  PAID_PLAN_KEYS,
  PLANS,
  type PaidPlanKey,
  type PlanKey,
} from '../billing/plans';
import {
  invoiceSubscriptionId,
  StripeApiError,
  StripeClient,
  subscriptionPeriod,
  type StripeInvoice,
  type StripeSubscription,
} from '../billing/stripe';
import { getConfig, type AppConfig } from '../config';
import type { Database } from '../db/client';
import {
  billingAccounts,
  billingEvents,
  billingInvoices,
  memberships,
  organizations,
  users,
  type BillingAccount,
} from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { AppError, conflict, notFound } from '../errors';
import { enqueueJob } from '../jobs/queue';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import { queueEmail } from '../mail';
import { usageCounts, type UsageCounts } from '../billing/usage';
import { recordAudit } from './audit';
import { inOrg, requirePermission, type OrgContext } from './context';

// ---------------------------------------------------------------------------
// 決済サービスの接続
// ---------------------------------------------------------------------------

let stripeOverride: StripeClient | null = null;
/** 試験用：決済サービスの接続を差し替える */
export function setStripeClientForTests(c: StripeClient | null) {
  stripeOverride = c;
}

export function billingManaged(config: AppConfig = getConfig()): boolean {
  return config.BILLING_DRIVER === 'stripe';
}

function stripe(config: AppConfig = getConfig()): StripeClient {
  if (stripeOverride) return stripeOverride;
  if (!billingManaged(config) || !config.STRIPE_SECRET_KEY)
    throw new AppError(
      503,
      'billing_unavailable',
      'この環境では決済サービスを設定していません。お申し込みは運営者にお問い合わせください',
    );
  return new StripeClient({ secretKey: config.STRIPE_SECRET_KEY, apiBase: config.STRIPE_API_BASE });
}

export function priceIdFor(plan: PaidPlanKey, config: AppConfig = getConfig()): string {
  const id = plan === 'starter' ? config.STRIPE_PRICE_STARTER : config.STRIPE_PRICE_BUSINESS;
  if (!id) throw new AppError(503, 'billing_unavailable', 'プランの価格が設定されていません');
  return id;
}

export function planForPrice(
  priceId: string | null | undefined,
  config: AppConfig = getConfig(),
): PaidPlanKey | null {
  if (!priceId) return null;
  if (priceId === config.STRIPE_PRICE_STARTER) return 'starter';
  if (priceId === config.STRIPE_PRICE_BUSINESS) return 'business';
  return null;
}

/** 決済サービスの失敗を利用者向けのエラーにする */
function stripeFailure(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof StripeApiError) {
    log.warn('billing.stripe_error', { status: err.status, code: err.code, message: err.message });
    return new AppError(
      502,
      'billing_provider_error',
      err.retryable
        ? '決済サービスに接続できませんでした。時間をおいて再度お試しください'
        : '決済サービスで処理できませんでした。内容を確認して再度お試しください',
      { providerCode: err.code },
    );
  }
  return err as AppError;
}

// ---------------------------------------------------------------------------
// 料金の表示（決済サービスの価格を正とする）
// ---------------------------------------------------------------------------

export interface PlanPrice {
  amount: number;
  currency: string;
  interval: 'day' | 'week' | 'month' | 'year';
  taxBehavior: 'inclusive' | 'exclusive' | 'unspecified';
}

let priceCache: { at: number; key: string; prices: Record<PaidPlanKey, PlanPrice | null> } | null =
  null;
const PRICE_CACHE_MS = 10 * 60_000;

export async function getPlanPrices(
  config: AppConfig = getConfig(),
): Promise<Record<PaidPlanKey, PlanPrice | null>> {
  const empty = { starter: null, business: null };
  if (!billingManaged(config)) return empty;
  const key = `${config.STRIPE_PRICE_STARTER}|${config.STRIPE_PRICE_BUSINESS}`;
  if (priceCache && priceCache.key === key && Date.now() - priceCache.at < PRICE_CACHE_MS)
    return priceCache.prices;
  const prices: Record<PaidPlanKey, PlanPrice | null> = { ...empty };
  let ok = true;
  for (const plan of PAID_PLAN_KEYS) {
    try {
      const p = await stripe(config).retrievePrice(priceIdFor(plan, config));
      prices[plan] =
        p.unit_amount != null && p.recurring
          ? {
              amount: p.unit_amount,
              currency: p.currency,
              interval: p.recurring.interval,
              taxBehavior: p.tax_behavior ?? 'unspecified',
            }
          : null;
    } catch (err) {
      ok = false;
      log.warn('billing.price_unavailable', { plan, err: String(err) });
    }
  }
  // 取得に失敗したときは覚えない（次の表示で取り直す）
  if (ok) priceCache = { at: Date.now(), key, prices };
  return prices;
}

export function resetPriceCacheForTests() {
  priceCache = null;
}

/** プランの上限に今の利用量が収まるか（下位のプランへの変更の前に確かめる） */
export function overLimits(plan: PlanKey, usage: UsageCounts): string[] {
  const l = PLANS[plan].limits;
  const over: string[] = [];
  if (usage.sites > l.sites) over.push(`サイト ${usage.sites}件（上限 ${l.sites}件）`);
  if (usage.customDomains > l.customDomains)
    over.push(`独自ドメイン ${usage.customDomains}件（上限 ${l.customDomains}件）`);
  if (usage.members > l.members) over.push(`メンバー ${usage.members}人（上限 ${l.members}人）`);
  if (usage.storageBytes > l.storageMb * 1024 * 1024)
    over.push(
      `素材 ${Math.ceil(usage.storageBytes / 1024 / 1024).toLocaleString('ja-JP')}MB（上限 ${l.storageMb.toLocaleString('ja-JP')}MB）`,
    );
  return over;
}

// ---------------------------------------------------------------------------
// 契約の表示
// ---------------------------------------------------------------------------

function accountView(a: BillingAccount | null, e: Entitlements) {
  return {
    state: e.state,
    stateLabel: STATE_LABELS[e.state],
    plan: e.plan,
    planName: PLANS[e.plan].name,
    source: e.source,
    limits: e.limits,
    canGrow: e.canGrow,
    readOnly: e.readOnly,
    servesPublicSites: e.servesPublicSites,
    periodEnd: e.periodEnd,
    graceUntil: e.graceUntil,
    endedAt: e.endedAt,
    purgeAfter: e.purgeAfter,
    purged: e.purged,
    cancelAtPeriodEnd: a?.cancelAtPeriodEnd ?? false,
    hasPaymentAccount: !!a?.stripeCustomerId,
    syncedAt: a?.syncedAt ?? null,
  };
}

export type BillingAccountView = ReturnType<typeof accountView>;

export async function getBillingOverview(ctx: OrgContext) {
  requirePermission(ctx, 'org.view');
  const config = getConfig();
  // 請求書（一覧・金額・ダウンロードのリンク）は所有者・管理者だけ（D-14）。他の役割には返さない
  const canViewInvoices = can(ctx.role, 'billing.view');
  const { account, entitlements, usage, invoices } = await inOrg(ctx, async (tx) => {
    const [account] = await tx
      .select()
      .from(billingAccounts)
      .where(eq(billingAccounts.orgId, ctx.orgId));
    const entitlements = await loadEntitlements(tx, ctx.orgId, config);
    const usage = await usageCounts(tx, ctx.orgId);
    const invoices = canViewInvoices
      ? await tx
          .select()
          .from(billingInvoices)
          .where(eq(billingInvoices.orgId, ctx.orgId))
          .orderBy(desc(billingInvoices.issuedAt))
          .limit(24)
      : null;
    return { account: account ?? null, entitlements, usage, invoices };
  });
  const prices = await getPlanPrices(config);
  return {
    managed: billingManaged(config),
    canManage: ctx.role === 'owner',
    account: accountView(account, entitlements),
    usage,
    retentionDays: config.BILLING_RETENTION_DAYS,
    graceDays: config.BILLING_GRACE_DAYS,
    plans: (['free', ...PAID_PLAN_KEYS] as PlanKey[]).map((key) => ({
      key,
      name: PLANS[key].name,
      description: PLANS[key].description,
      limits: PLANS[key].limits,
      price: key === 'free' ? null : prices[key as PaidPlanKey],
      /** 今の利用量で収まらない項目（下位への変更の前に減らすもの） */
      overLimits: overLimits(key, usage),
    })),
    canViewInvoices,
    invoices:
      invoices?.map((i) => ({
        id: i.id,
        number: i.number,
        status: i.status,
        currency: i.currency,
        total: i.total,
        amountPaid: i.amountPaid,
        refundedAmount: i.refundedAmount,
        periodStart: i.periodStart,
        periodEnd: i.periodEnd,
        issuedAt: i.issuedAt,
        hostedInvoiceUrl: i.hostedInvoiceUrl,
      })) ?? null,
  };
}

// ---------------------------------------------------------------------------
// 申込・変更・解約（所有者だけ）
// ---------------------------------------------------------------------------

/** 契約の行を作り、ロックして返す（同じ組織の申込・反映を順番に処理する） */
async function lockAccount(tx: Tx, orgId: string): Promise<BillingAccount> {
  await tx.insert(billingAccounts).values({ orgId }).onConflictDoNothing();
  const [a] = await tx
    .select()
    .from(billingAccounts)
    .where(eq(billingAccounts.orgId, orgId))
    .for('update');
  return a!;
}

function entitlementsOf(a: BillingAccount | null, config: AppConfig, now = new Date()) {
  return computeEntitlements(a, {
    driver: config.BILLING_DRIVER,
    graceDays: config.BILLING_GRACE_DAYS,
    defaultAiBudgetYen: config.AI_MONTHLY_BUDGET_YEN,
    now,
  });
}

const PlanInput = z.object({
  plan: z.string().refine(isPaidPlanKey, { message: 'プランを選んでください' }),
});

async function orgAndSlug(tx: Tx, orgId: string) {
  const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
  if (!org) throw notFound('組織');
  return org;
}

function billingPageUrl(slug: string): string {
  return `${getConfig().APP_BASE_URL.replace(/\/$/, '')}/app/${slug}/billing`;
}

/** 有料プランを申し込む（決済サービスの決済画面の URL を返す） */
export async function startCheckout(ctx: OrgContext & { userEmail?: string }, input: unknown) {
  requirePermission(ctx, 'billing.manage');
  const { plan } = PlanInput.parse(input) as { plan: PaidPlanKey };
  const config = getConfig();
  const client = stripe(config);
  const price = priceIdFor(plan, config);
  try {
    return await inOrg(ctx, async (tx) => {
      const account = await lockAccount(tx, ctx.orgId);
      const e = entitlementsOf(account, config);
      if (account.source === 'manual')
        throw conflict(
          'manual_contract',
          'この組織は個別の契約です。プランの変更は運営者にお問い合わせください',
        );
      if (['active', 'canceling', 'past_due', 'restricted'].includes(e.state))
        throw conflict(
          'already_subscribed',
          'すでに有料の契約があります。プランの変更・支払い方法の更新は「契約・請求」から行ってください',
        );
      if (e.purged)
        throw conflict(
          'contract_purged',
          'この組織のデータは保持期間を過ぎたため削除しました。新しい組織を作成してください',
        );
      const [deletion] = await tx
        .select({ at: organizations.deletionScheduledFor })
        .from(organizations)
        .where(eq(organizations.id, ctx.orgId));
      if (deletion?.at)
        throw conflict(
          'org_deletion_scheduled',
          '組織の削除が予定されているため、申し込めません。続けて使う場合は、先に「組織の設定」から削除を取り消してください',
        );
      const org = await orgAndSlug(tx, ctx.orgId);

      // 申込中の決済画面があれば使い回す（同じ組織から2つ申し込めないようにする）
      if (account.checkoutSessionId) {
        const s = await client.retrieveCheckoutSession(account.checkoutSessionId);
        if (s.status === 'complete') {
          throw conflict(
            'checkout_completed',
            'お申し込みは完了しています。反映まで少しお待ちください',
          );
        }
        const fresh = s.status === 'open' && s.url && s.expires_at * 1000 > Date.now() + 5 * 60_000;
        if (fresh && account.checkoutPlan === plan) return { url: s.url!, reused: true };
        if (s.status === 'open') {
          try {
            await client.expireCheckoutSession(s.id);
          } catch (err) {
            // 期限切れにする間に支払いが完了した
            const again = await client.retrieveCheckoutSession(s.id);
            if (again.status === 'complete')
              throw conflict(
                'checkout_completed',
                'お申し込みは完了しています。反映まで少しお待ちください',
              );
            throw err;
          }
        }
      }

      let customerId = account.stripeCustomerId;
      if (!customerId) {
        const c = await client.createCustomer(
          { name: org.name, email: ctx.userEmail, orgId: ctx.orgId },
          `customer:${ctx.orgId}`,
        );
        customerId = c.id;
      }
      const page = billingPageUrl(org.slug);
      const session = await client.createCheckoutSession(
        {
          customer: customerId,
          price,
          orgId: ctx.orgId,
          plan,
          successUrl: `${page}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${page}?checkout=canceled`,
        },
        `checkout:${ctx.orgId}:${randomUUID()}`,
      );
      await tx
        .update(billingAccounts)
        .set({
          stripeCustomerId: customerId,
          checkoutSessionId: session.id,
          checkoutPlan: plan,
          checkoutExpiresAt: new Date(session.expires_at * 1000),
          updatedAt: new Date(),
        })
        .where(eq(billingAccounts.orgId, ctx.orgId));
      await recordAudit(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: 'billing.checkout_started',
        targetType: 'billing',
        targetId: ctx.orgId,
        data: { plan },
      });
      if (!session.url)
        throw new AppError(502, 'billing_provider_error', '決済画面を作れませんでした');
      return { url: session.url, reused: false };
    });
  } catch (err) {
    // 決済画面での支払いが先に済んでいた：通知を待たずに取り直す
    if (err instanceof AppError && err.code === 'checkout_completed')
      await syncCustomer(ctx.db, { orgId: ctx.orgId }, 'checkout_completed').catch(() => null);
    throw stripeFailure(err);
  }
}

/** 決済画面から戻ったとき：通知を待たずに状態を取り直す */
export async function confirmCheckout(ctx: OrgContext, sessionIdRaw: unknown) {
  requirePermission(ctx, 'org.view');
  const sessionId = z
    .string()
    .regex(/^cs_[A-Za-z0-9_]+$/)
    .parse(sessionIdRaw);
  try {
    const s = await stripe().retrieveCheckoutSession(sessionId);
    if (s.client_reference_id !== ctx.orgId) throw notFound('お申し込み');
    if (s.status === 'complete' && s.customer) {
      await syncCustomer(ctx.db, { orgId: ctx.orgId, customerId: s.customer }, 'checkout_return');
    }
    return { status: s.status };
  } catch (err) {
    throw stripeFailure(err);
  }
}

async function liveSubscription(client: StripeClient, account: BillingAccount) {
  if (!account.stripeSubscriptionId) return null;
  return client.retrieveSubscription(account.stripeSubscriptionId);
}

/** プランを変更する（日割りで差額を請求・充当する。下位のプランは今の利用量が収まるときだけ） */
export async function changePlan(ctx: OrgContext, input: unknown) {
  requirePermission(ctx, 'billing.manage');
  const { plan } = PlanInput.parse(input) as { plan: PaidPlanKey };
  const requestId = z
    .string()
    .min(8)
    .max(64)
    .parse((input as { requestId?: unknown })?.requestId ?? randomUUID());
  const config = getConfig();
  const client = stripe(config);
  try {
    await inOrg(ctx, async (tx) => {
      const account = await lockAccount(tx, ctx.orgId);
      const e = entitlementsOf(account, config);
      if (account.source === 'manual')
        throw conflict(
          'manual_contract',
          'この組織は個別の契約です。プランの変更は運営者にお問い合わせください',
        );
      if (e.state === 'past_due' || e.state === 'restricted')
        throw conflict(
          'payment_required',
          'お支払いが確認できていないため、プランを変更できません。先に支払い方法を更新してください',
        );
      if (e.state !== 'active' && e.state !== 'canceling')
        throw conflict('not_subscribed', '有料の契約がありません。プランを申し込んでください');
      if (e.plan === plan) return;
      const over = overLimits(plan, await usageCounts(tx, ctx.orgId));
      if (over.length)
        throw conflict(
          'over_plan_limits',
          `${PLANS[plan].name}プランの上限を超えているため変更できません。先に減らしてください：${over.join('、')}`,
          { over },
        );
      const sub = await liveSubscription(client, account);
      if (!sub) throw conflict('not_subscribed', '有料の契約がありません');
      const updated = await client.changeSubscriptionPrice(
        sub,
        priceIdFor(plan, config),
        plan,
        `change:${sub.id}:${plan}:${requestId}`,
      );
      await recordAudit(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: 'billing.plan_change_requested',
        targetType: 'billing',
        targetId: ctx.orgId,
        data: { from: e.plan, to: plan },
      });
      // 支払いが済まなかった変更は決済サービス側で保留になり、プランは変わらない
      const applied = planForPrice(updated.items.data[0]?.price.id, config) === plan;
      if (!applied)
        throw new AppError(
          402,
          'plan_change_payment_failed',
          '差額のお支払いが完了しなかったため、プランは変わっていません。支払い方法を確認してください',
        );
    });
  } catch (err) {
    throw stripeFailure(err);
  }
  await syncCustomer(ctx.db, { orgId: ctx.orgId }, 'plan_change');
  return getBillingOverview(ctx);
}

/** 期間の終わりで解約する（cancel=false で予約を取り消す） */
export async function setCancellation(ctx: OrgContext, cancel: boolean) {
  requirePermission(ctx, 'billing.manage');
  const config = getConfig();
  const client = stripe(config);
  try {
    await inOrg(ctx, async (tx) => {
      const account = await lockAccount(tx, ctx.orgId);
      const e = entitlementsOf(account, config);
      if (account.source === 'manual')
        throw conflict(
          'manual_contract',
          'この組織は個別の契約です。解約は運営者にお問い合わせください',
        );
      if (cancel && e.state === 'canceling') return;
      if (!cancel && e.state !== 'canceling')
        throw conflict('not_canceling', '解約の予約はありません');
      if (cancel && !['active', 'past_due', 'restricted'].includes(e.state))
        throw conflict('not_subscribed', '解約できる有料の契約がありません');
      const sub = await liveSubscription(client, account);
      if (!sub) throw conflict('not_subscribed', '有料の契約がありません');
      await client.setCancelAtPeriodEnd(
        sub.id,
        cancel,
        `cancel:${sub.id}:${cancel}:${randomUUID()}`,
      );
      await recordAudit(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: cancel ? 'billing.cancel_requested' : 'billing.cancel_withdrawn',
        targetType: 'billing',
        targetId: ctx.orgId,
      });
    });
  } catch (err) {
    throw stripeFailure(err);
  }
  await syncCustomer(ctx.db, { orgId: ctx.orgId }, cancel ? 'cancel' : 'resume');
  return getBillingOverview(ctx);
}

/** 支払い方法の変更・請求書の確認（決済サービスの管理画面） */
export async function createPortalSession(ctx: OrgContext) {
  requirePermission(ctx, 'billing.manage');
  const [account] = await inOrg(ctx, (tx) =>
    tx.select().from(billingAccounts).where(eq(billingAccounts.orgId, ctx.orgId)),
  );
  if (!account?.stripeCustomerId)
    throw conflict(
      'no_payment_account',
      'まだお支払いの登録がありません。先にプランを申し込んでください',
    );
  const org = await inOrg(ctx, (tx) => orgAndSlug(tx, ctx.orgId));
  try {
    const s = await stripe().createPortalSession({
      customer: account.stripeCustomerId,
      returnUrl: billingPageUrl(org.slug),
    });
    return { url: s.url };
  } catch (err) {
    throw stripeFailure(err);
  }
}

// ---------------------------------------------------------------------------
// 決済サービスの状態の反映（Webhook・決済画面からの戻り・照合で共通）
// ---------------------------------------------------------------------------

/** 有料として扱う（重複の判定に使う）状態 */
const LIVE_PAID = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused']);

export interface SyncResult {
  orgId: string | null;
  /** 変わった項目（照合の報告に使う） */
  changed: string[];
  from: ContractState | null;
  to: ContractState | null;
  duplicatesCanceled: string[];
}

/** 顧客ID・契約ID・組織ID のどれかから組織を特定する */
async function resolveOrgId(
  db: Database,
  client: StripeClient,
  ref: { orgId?: string; customerId?: string | null; subscriptionId?: string | null },
): Promise<{ orgId: string; customerId: string | null } | null> {
  return withSystem(db, async (tx) => {
    const conds = [];
    if (ref.orgId) conds.push(eq(billingAccounts.orgId, ref.orgId));
    if (ref.customerId) conds.push(eq(billingAccounts.stripeCustomerId, ref.customerId));
    if (ref.subscriptionId)
      conds.push(eq(billingAccounts.stripeSubscriptionId, ref.subscriptionId));
    for (const c of conds) {
      const [a] = await tx.select().from(billingAccounts).where(c);
      if (a) return { orgId: a.orgId, customerId: a.stripeCustomerId ?? ref.customerId ?? null };
    }
    // 申込の直後で、まだ顧客IDを記録していない：決済サービスの記録（metadata.org_id）から探す
    let orgId: string | undefined;
    let customerId = ref.customerId ?? null;
    if (ref.subscriptionId) {
      const sub = await client.retrieveSubscription(ref.subscriptionId);
      orgId = sub.metadata?.org_id;
      customerId = sub.customer;
    }
    if (!orgId || !/^[0-9a-f-]{36}$/i.test(orgId)) return null;
    const [org] = await tx
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, orgId));
    return org ? { orgId: org.id, customerId } : null;
  });
}

/**
 * 組織の契約を決済サービスの最新の状態に合わせる。組織の行をロックしてから取得するので、
 * 同時に届いた通知・古い通知の後着があっても、最後に書くのは最新の状態になる。
 */
export async function syncCustomer(
  db: Database,
  ref: { orgId?: string; customerId?: string | null; subscriptionId?: string | null },
  reason: string,
): Promise<SyncResult> {
  const config = getConfig();
  const client = stripe(config);
  const resolved = await resolveOrgId(db, client, ref);
  if (!resolved) return { orgId: null, changed: [], from: null, to: null, duplicatesCanceled: [] };
  const { orgId } = resolved;

  return withSystem(db, async (tx) => {
    const before = await lockAccount(tx, orgId);
    const customerId = before.stripeCustomerId ?? resolved.customerId;
    if (!customerId || before.source === 'manual') {
      return { orgId, changed: [], from: null, to: null, duplicatesCanceled: [] };
    }
    const subs = await client.listSubscriptions(customerId);
    // 主の契約：記録済みの有料の契約 → 最も古い有料の契約 → 最新の契約（解約済み・未完了を含む）
    const paid = subs.filter((s) => LIVE_PAID.has(s.status)).sort((a, b) => a.created - b.created);
    const primary =
      paid.find((s) => s.id === before.stripeSubscriptionId) ??
      paid[0] ??
      [...subs].sort((a, b) => b.created - a.created)[0] ??
      null;
    const duplicates = paid.filter((s) => s.id !== primary?.id);

    const now = new Date();
    const next = applySubscription(before, primary, customerId, config, now);
    // 決済画面での申込が終わったら、申込中の記録を消す
    if (primary && before.checkoutSessionId && LIVE_PAID.has(primary.status)) {
      next.checkoutSessionId = null;
      next.checkoutPlan = null;
      next.checkoutExpiresAt = null;
    }
    const [after] = await tx
      .update(billingAccounts)
      .set({ ...next, syncedAt: now, updatedAt: now })
      .where(eq(billingAccounts.orgId, orgId))
      .returning();

    // 請求書の写し（決済サービスの ID で1件にまとめる）
    const invoices = await client.listInvoices(customerId);
    for (const inv of invoices) await upsertInvoice(tx, orgId, inv);

    // 二重の申込：後から来た有料の契約を取り消し、支払い済みの請求を返金する
    const canceled: string[] = [];
    for (const dup of duplicates) {
      await cancelDuplicate(tx, client, orgId, dup, invoices);
      canceled.push(dup.id);
    }

    const changed = diffFields(before, after!);
    const fromE = entitlementsOf(before, config, now);
    const toE = entitlementsOf(after!, config, now);
    if (changed.length || canceled.length) {
      await recordAudit(tx, {
        orgId,
        actorUserId: null,
        action: 'billing.synced',
        targetType: 'billing',
        targetId: orgId,
        data: {
          reason,
          changed,
          from: fromE.state,
          to: toE.state,
          plan: toE.plan,
          duplicatesCanceled: canceled,
        },
      });
    }
    await onTransition(tx, orgId, before, after!, fromE, toE, config);
    return { orgId, changed, from: fromE.state, to: toE.state, duplicatesCanceled: canceled };
  });
}

type AccountPatch = Partial<typeof billingAccounts.$inferInsert>;

function applySubscription(
  before: BillingAccount,
  sub: StripeSubscription | null,
  customerId: string,
  config: AppConfig,
  now: Date,
): AccountPatch {
  const patch: AccountPatch = { stripeCustomerId: customerId };
  if (!sub) {
    return { ...patch, subscriptionStatus: null, stripeSubscriptionId: null };
  }
  const priceId = sub.items.data[0]?.price.id ?? null;
  const period = subscriptionPeriod(sub);
  const mapped =
    planForPrice(priceId, config) ?? (isPaidPlanKey(sub.metadata?.plan) ? sub.metadata.plan : null);
  if (!mapped && priceId)
    log.warn('billing.unknown_price', { orgId: before.orgId, priceId, subscription: sub.id });
  const wasPaid = before.plan !== 'free' || LIVE_PAID.has(before.subscriptionStatus ?? '');
  Object.assign(patch, {
    stripeSubscriptionId: sub.id,
    stripePriceId: priceId,
    subscriptionStatus: sub.status,
    currentPeriodStart: period.start,
    currentPeriodEnd: period.end,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
  });
  if (LIVE_PAID.has(sub.status)) {
    patch.plan = mapped ?? before.plan;
    // 再開：終了の記録と削除の予定を取り消す
    patch.endedAt = null;
    patch.purgeAfter = null;
  }
  if (sub.status === 'past_due' || sub.status === 'unpaid') {
    patch.pastDueSince = before.pastDueSince ?? now;
  } else {
    patch.pastDueSince = null;
  }
  if (sub.status === 'canceled' || sub.status === 'incomplete_expired') {
    if (wasPaid && sub.status === 'canceled') {
      const ended = before.endedAt ?? (sub.ended_at ? new Date(sub.ended_at * 1000) : now);
      patch.endedAt = ended;
      patch.purgeAfter =
        before.purgeAfter ?? new Date(ended.getTime() + config.BILLING_RETENTION_DAYS * 86_400_000);
    }
    patch.cancelAtPeriodEnd = false;
  }
  return patch;
}

const DIFF_KEYS = [
  'plan',
  'subscriptionStatus',
  'stripeSubscriptionId',
  'stripePriceId',
  'cancelAtPeriodEnd',
  'currentPeriodEnd',
  'pastDueSince',
  'endedAt',
  'purgeAfter',
] as const;

function diffFields(a: BillingAccount, b: BillingAccount): string[] {
  const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : (v ?? null));
  return DIFF_KEYS.filter((k) => norm(a[k]) !== norm(b[k]));
}

async function upsertInvoice(tx: Tx, orgId: string, inv: StripeInvoice) {
  const values = {
    orgId,
    stripeInvoiceId: inv.id,
    stripeSubscriptionId: invoiceSubscriptionId(inv),
    number: inv.number,
    status: inv.status,
    currency: inv.currency,
    total: inv.total,
    amountDue: inv.amount_due,
    amountPaid: inv.amount_paid,
    attemptCount: inv.attempt_count,
    billingReason: inv.billing_reason,
    periodStart: inv.period_start ? new Date(inv.period_start * 1000) : null,
    periodEnd: inv.period_end ? new Date(inv.period_end * 1000) : null,
    hostedInvoiceUrl: inv.hosted_invoice_url,
    invoicePdf: inv.invoice_pdf,
    issuedAt: new Date(inv.created * 1000),
  };
  await tx
    .insert(billingInvoices)
    .values(values)
    .onConflictDoUpdate({
      target: billingInvoices.stripeInvoiceId,
      set: { ...values, orgId: sql`${billingInvoices.orgId}`, updatedAt: new Date() },
    });
}

async function cancelDuplicate(
  tx: Tx,
  client: StripeClient,
  orgId: string,
  dup: StripeSubscription,
  invoices: StripeInvoice[],
) {
  await client.cancelSubscriptionNow(dup.id, `dup-cancel:${dup.id}`).catch((err) => {
    // すでに取り消し済み
    if (err instanceof StripeApiError && err.status === 404) return null;
    throw err;
  });
  let refunded = 0;
  for (const inv of invoices) {
    if (invoiceSubscriptionId(inv) !== dup.id || inv.amount_paid <= 0) continue;
    const r = await client.refundInvoice(inv, `dup-refund:${inv.id}`);
    refunded += r.amount;
    await tx
      .update(billingInvoices)
      .set({ refundedAmount: r.amount, updatedAt: new Date() })
      .where(eq(billingInvoices.stripeInvoiceId, inv.id));
  }
  log.warn('billing.duplicate_subscription_canceled', { orgId, subscription: dup.id, refunded });
  await recordAudit(tx, {
    orgId,
    actorUserId: null,
    action: 'billing.duplicate_canceled',
    targetType: 'billing',
    targetId: orgId,
    data: { subscription: dup.id, refunded },
  });
  await notifyOwners(
    tx,
    orgId,
    'billing.duplicate_canceled',
    '重複したお申し込みを取り消しました',
    (org) =>
      [
        `「${org.name}」で同じ契約のお申し込みが重複していたため、後から届いたお申し込みを取り消しました。`,
        refunded > 0
          ? `お支払い済みの ${yen(refunded)} は返金の手続きをしました（カード会社により反映に日数がかかります）。`
          : '',
        '今の契約はそのまま続きます。',
      ]
        .filter(Boolean)
        .join('\n'),
  );
  await notifyOperators(
    tx,
    'billing.duplicate_canceled',
    '重複した申込を取り消しました',
    `組織 ${orgId} の重複した契約 ${dup.id} を取り消し、${yen(refunded)} を返金しました。運営の画面で確認してください。`,
  );
}

export const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`;
const dateJa = (d: Date | null) =>
  d
    ? d.toLocaleDateString('ja-JP', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : '—';

/** 状態の変化を知らせ、必要な後処理（猶予の確認・データの削除）の予定を積む */
async function onTransition(
  tx: Tx,
  orgId: string,
  before: BillingAccount,
  after: BillingAccount,
  fromE: Entitlements,
  toE: Entitlements,
  config: AppConfig,
) {
  const from = fromE.state;
  const to = toE.state;
  const paidStates: ContractState[] = ['active', 'canceling', 'past_due', 'restricted'];
  const link = async () => billingPageUrl((await orgAndSlug(tx, orgId)).slug);

  if (to === 'active' && !paidStates.includes(from)) {
    await notifyOwners(
      tx,
      orgId,
      'billing.subscribed',
      'お申し込みありがとうございます',
      async (org) =>
        [
          `「${org.name}」の${PLANS[toE.plan].name}プランのお申し込みを受け付けました。`,
          from === 'ended' ? '契約の終了で止めていた公開サイトの配信を再開しました。' : '',
          `次回の更新日：${dateJa(toE.periodEnd)}`,
          `契約・請求：${await link()}`,
        ]
          .filter(Boolean)
          .join('\n'),
    );
    return;
  }
  if (paidStates.includes(from) && paidStates.includes(to) && fromE.plan !== toE.plan) {
    await notifyOwners(
      tx,
      orgId,
      'billing.plan_changed',
      'プランを変更しました',
      async (org) =>
        `「${org.name}」のプランを${PLANS[fromE.plan].name}から${PLANS[toE.plan].name}に変更しました。差額は日割りで精算します。\n契約・請求：${await link()}`,
    );
  }
  if (to === 'canceling' && from !== 'canceling') {
    await notifyOwners(tx, orgId, 'billing.cancel_scheduled', '解約を受け付けました', async (org) =>
      [
        `「${org.name}」の解約を受け付けました。${dateJa(toE.periodEnd)}まで今のプランで利用できます。`,
        `契約が終わると公開サイトの配信を止め、管理画面は閲覧のみになります。データは${config.BILLING_RETENTION_DAYS}日間保持し、その後に削除します。`,
        `期間内なら「契約・請求」から解約を取り消せます：${await link()}`,
      ].join('\n'),
    );
  }
  if (from === 'canceling' && to === 'active') {
    await notifyOwners(
      tx,
      orgId,
      'billing.cancel_withdrawn',
      '解約の予約を取り消しました',
      async (org) =>
        `「${org.name}」の解約の予約を取り消しました。契約は続きます。\n契約・請求：${await link()}`,
    );
  }
  if (to === 'past_due' && from !== 'past_due' && after.pastDueSince) {
    await notifyOwners(
      tx,
      orgId,
      'billing.payment_failed',
      'お支払いができませんでした',
      async (org) =>
        [
          `「${org.name}」のご請求のお支払いができませんでした。`,
          `${dateJa(toE.graceUntil)}までに支払い方法を更新してください。それまでは今まで通り利用できます。`,
          '期限を過ぎると、公開中のサイトの配信は続けたまま、公開・AI・サイト等の追加を停止します。',
          `支払い方法の更新：${await link()}`,
        ].join('\n'),
    );
    // 猶予の期限に、まだ未払いなら制限したことを知らせる
    await enqueueJob(tx, {
      type: BILLING_NOTICE_JOB,
      orgId,
      payload: { orgId, kind: 'grace_ended' },
      idempotencyKey: `grace:${orgId}:${after.pastDueSince.toISOString()}`,
      runAt: toE.graceUntil ?? new Date(),
      maxAttempts: 5,
    });
  }
  if ((from === 'past_due' || from === 'restricted') && (to === 'active' || to === 'canceling')) {
    await notifyOwners(
      tx,
      orgId,
      'billing.payment_recovered',
      'お支払いを確認しました',
      async (org) =>
        `「${org.name}」のお支払いを確認しました。${from === 'restricted' ? '停止していた公開・AI・追加を再開しました。' : ''}\n契約・請求：${await link()}`,
    );
  }
  if (to === 'ended' && from !== 'ended' && after.endedAt && after.purgeAfter) {
    await notifyOwners(tx, orgId, 'billing.contract_ended', '契約が終了しました', async (org) =>
      [
        `「${org.name}」の契約が終了しました。公開サイトの配信を止め、管理画面は閲覧のみになりました。`,
        `データ（サイト・フォームの受信・素材）は${dateJa(after.purgeAfter)}まで保持し、その後に削除します。`,
        `それまでに再度お申し込みいただくと、そのまま再開できます：${await link()}`,
      ].join('\n'),
    );
    await scheduleLifecycleJobs(tx, orgId, after.endedAt, after.purgeAfter);
  }
}

/** 契約終了後の予定：削除の7日前の案内と、保持期間後の削除 */
async function scheduleLifecycleJobs(tx: Tx, orgId: string, endedAt: Date, purgeAfter: Date) {
  const key = `${orgId}:${endedAt.toISOString()}`;
  const remindAt = new Date(purgeAfter.getTime() - 7 * 86_400_000);
  if (remindAt > new Date())
    await enqueueJob(tx, {
      type: BILLING_NOTICE_JOB,
      orgId,
      payload: { orgId, kind: 'purge_reminder' },
      idempotencyKey: `purge-reminder:${key}`,
      runAt: remindAt,
      maxAttempts: 5,
    });
  await enqueueJob(tx, {
    type: BILLING_PURGE_JOB,
    orgId,
    payload: { orgId },
    idempotencyKey: `purge:${key}`,
    runAt: purgeAfter,
    maxAttempts: 5,
    timeoutMs: 10 * 60_000,
  });
}

// ---------------------------------------------------------------------------
// 通知
// ---------------------------------------------------------------------------

async function ownerRecipients(tx: Tx, orgId: string) {
  return tx
    .select({ email: users.email, name: users.displayName })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(eq(memberships.orgId, orgId), eq(memberships.role, 'owner'), isNull(users.disabledAt)),
    );
}

export async function notifyOwners(
  tx: Tx,
  orgId: string,
  kind: string,
  subject: string,
  body: (org: { name: string; slug: string }) => string | Promise<string>,
) {
  const org = await orgAndSlug(tx, orgId);
  const text = await body(org);
  for (const r of await ownerRecipients(tx, orgId)) {
    await queueEmail(tx, {
      to: r.email,
      subject: `【${org.name}】${subject}`,
      text: `${r.name} 様\n\n${text}\n`,
      kind,
    });
  }
}

export async function notifyOperators(tx: Tx, kind: string, subject: string, text: string) {
  const ops = await tx
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.platformRole, 'operator'), isNull(users.disabledAt)));
  for (const o of ops) {
    await queueEmail(tx, { to: o.email, subject: `［運営］${subject}`, text, kind });
  }
}

// ---------------------------------------------------------------------------
// Webhook の受け取りと処理
// ---------------------------------------------------------------------------

export const BILLING_EVENT_JOB = 'billing.event';
export const BILLING_NOTICE_JOB = 'billing.notice';
export const BILLING_PURGE_JOB = 'billing.purge';

/** 状態の取り直しをする通知の種類。それ以外は記録だけして処理しない */
const HANDLED_EVENTS = new Set([
  'checkout.session.completed',
  'checkout.session.expired',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
  'invoice.created',
  'invoice.finalized',
  'invoice.paid',
  'invoice.payment_succeeded',
  'invoice.payment_failed',
  'invoice.payment_action_required',
  'invoice.updated',
  'invoice.voided',
  'invoice.marked_uncollectible',
  'charge.refunded',
]);

export interface IncomingEvent {
  id: string;
  type: string;
  created: number;
  livemode: boolean;
  data: { object: Record<string, unknown> };
}

/**
 * 署名を検証済みの通知を記録し、処理のジョブを積む（同じトランザクション）。
 * 同じイベントID の再送は回数だけ数え、処理は1回にまとめる（失敗していたものだけ処理し直す）。
 */
export async function receiveStripeEvent(db: Database, ev: IncomingEvent) {
  const obj = ev.data?.object ?? {};
  const objectId = typeof obj.id === 'string' ? obj.id : null;
  const customerId =
    typeof obj.customer === 'string'
      ? obj.customer
      : obj.object === 'customer' && objectId
        ? objectId
        : null;
  const handled = HANDLED_EVENTS.has(ev.type);
  return withSystem(db, async (tx) => {
    const [row] = await tx
      .insert(billingEvents)
      .values({
        id: ev.id,
        type: ev.type,
        objectId,
        customerId,
        livemode: ev.livemode,
        eventCreatedAt: new Date(ev.created * 1000),
        status: handled ? 'received' : 'ignored',
      })
      .onConflictDoUpdate({
        target: billingEvents.id,
        set: { deliveries: sql`${billingEvents.deliveries} + 1`, updatedAt: new Date() },
      })
      .returning();
    const duplicate = row!.deliveries > 1;
    if (!handled) return { duplicate, status: row!.status };
    if (!duplicate || row!.status === 'failed') {
      // 組織が分かれば記録しておく（運営の画面と、組織ごとのジョブの確認のため）
      const [owner] = customerId
        ? await tx
            .select({ orgId: billingAccounts.orgId })
            .from(billingAccounts)
            .where(eq(billingAccounts.stripeCustomerId, customerId))
        : [];
      const { job } = await enqueueJob(tx, {
        type: BILLING_EVENT_JOB,
        orgId: owner?.orgId ?? null,
        payload: { eventId: ev.id },
        idempotencyKey: duplicate ? `${ev.id}:${row!.deliveries}` : ev.id,
        maxAttempts: 8,
        timeoutMs: 120_000,
      });
      await tx
        .update(billingEvents)
        .set({ jobId: job.id, status: 'received', error: null, orgId: owner?.orgId ?? null })
        .where(eq(billingEvents.id, ev.id));
    }
    return { duplicate, status: row!.status };
  });
}

export const billingEventHandler: JobHandler = {
  type: BILLING_EVENT_JOB,
  async run({ db, job }) {
    const eventId = String(job.payload.eventId ?? '');
    const [ev] = await withSystem(db, (tx) =>
      tx.select().from(billingEvents).where(eq(billingEvents.id, eventId)),
    );
    if (!ev) return { skipped: 'event_not_found' };
    if (ev.status === 'processed' || ev.status === 'ignored') return { status: ev.status };
    const subscriptionId = ev.objectId?.startsWith('sub_') ? ev.objectId : null;
    try {
      const r = await syncCustomer(db, { customerId: ev.customerId, subscriptionId }, ev.type);
      await withSystem(db, (tx) =>
        tx
          .update(billingEvents)
          .set({
            status: r.orgId ? 'processed' : 'ignored',
            orgId: r.orgId,
            processedAt: new Date(),
            error: r.orgId
              ? null
              : { code: 'org_not_found', message: '対象の組織が見つかりません' },
            updatedAt: new Date(),
          })
          .where(eq(billingEvents.id, eventId)),
      );
      return { orgId: r.orgId, from: r.from, to: r.to, changed: r.changed };
    } catch (err) {
      const retryable = !(err instanceof StripeApiError) || err.retryable;
      const final = !retryable || job.attempts >= job.maxAttempts;
      if (final)
        await withSystem(db, (tx) =>
          tx
            .update(billingEvents)
            .set({
              status: 'failed',
              error: {
                code: err instanceof StripeApiError ? (err.code ?? 'stripe_error') : 'unexpected',
                message: err instanceof Error ? err.message : String(err),
              },
              updatedAt: new Date(),
            })
            .where(eq(billingEvents.id, eventId)),
        );
      throw new JobError(
        `決済サービスの状態を反映できませんでした：${err instanceof Error ? err.message : String(err)}`,
        err instanceof StripeApiError ? `stripe_${err.code ?? err.status}` : 'billing_sync',
        retryable,
      );
    }
  },
};

/** 猶予の期限・削除の7日前の案内 */
export const billingNoticeHandler: JobHandler = {
  type: BILLING_NOTICE_JOB,
  async run({ db, job }) {
    const orgId = String(job.payload.orgId ?? '');
    const kind = String(job.payload.kind ?? '');
    const config = getConfig();
    if (kind === 'ai_platform_budget') {
      await withSystem(db, (tx) =>
        notifyOperators(
          tx,
          'ai.platform_budget',
          `AI の月間原価が全体の上限に達しました（${String(job.payload.month)}）`,
          [
            `今月の全組織の AI 原価が ${yen(Number(job.payload.usedYen ?? 0))} となり、上限 ${yen(Number(job.payload.limitYen ?? 0))} に達したため、新しい AI 依頼を止めています。`,
            '組織ごとの利用量を運営の画面で確認し、不正な利用・設定の誤りがないか調べてください。',
            '上限を変えるときは AI_PLATFORM_MONTHLY_BUDGET_YEN を秘密管理で更新して再起動します（docs/OPERATIONS.md）。',
          ].join('\n'),
        ),
      );
      return { notified: 'ai_platform_budget' };
    }
    return withSystem(db, async (tx) => {
      const e = await loadEntitlements(tx, orgId, config);
      const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
      if (!org) return { skipped: 'org_not_found' };
      if (kind === 'grace_ended') {
        if (e.state !== 'restricted') return { skipped: e.state };
        await notifyOwners(
          tx,
          orgId,
          'billing.restricted',
          '公開・AI・追加を停止しました',
          async (o) =>
            [
              `「${o.name}」のお支払いが確認できないため、公開・AI・サイト等の追加を停止しました。`,
              '公開中のサイトの配信と、下書きの編集は続けられます。',
              `支払い方法を更新すると、すぐに再開します：${billingPageUrl(o.slug)}`,
            ].join('\n'),
        );
        return { notified: 'restricted' };
      }
      if (kind === 'purge_reminder') {
        if (e.state !== 'ended' || e.purged || !e.purgeAfter) return { skipped: e.state };
        await notifyOwners(
          tx,
          orgId,
          'billing.purge_reminder',
          'データの削除まであと7日です',
          async (o) =>
            [
              `「${o.name}」は契約が終了しています。${dateJa(e.purgeAfter)}にサイト・フォームの受信・素材を削除します。`,
              `必要なデータは期限までに書き出すか、再度お申し込みください：${billingPageUrl(o.slug)}`,
            ].join('\n'),
        );
        return { notified: 'purge_reminder' };
      }
      return { skipped: 'unknown_kind' };
    });
  },
};

// ---------------------------------------------------------------------------
// 運営者の操作（手動の契約・照合）
// ---------------------------------------------------------------------------

/** 請求書払いなどの個別の契約を設定する（運営者のコマンドから） */
export async function grantManualPlan(
  db: Database,
  orgId: string,
  plan: PlanKey,
  note: string | null,
): Promise<{ changed: boolean }> {
  return withSystem(db, async (tx) => {
    const a = await lockAccount(tx, orgId);
    const config = getConfig();
    const e = entitlementsOf(a, config);
    if (
      a.source === 'stripe' &&
      ['active', 'canceling', 'past_due', 'restricted'].includes(e.state)
    )
      throw conflict(
        'stripe_subscription_active',
        '決済サービスの有料の契約があります。先に解約してから個別の契約にしてください',
      );
    if (a.source === 'manual' && a.plan === plan && (a.manualNote ?? null) === note)
      return { changed: false };
    await tx
      .update(billingAccounts)
      .set({
        source: 'manual',
        plan,
        manualNote: note,
        endedAt: null,
        purgeAfter: null,
        pastDueSince: null,
        updatedAt: new Date(),
      })
      .where(eq(billingAccounts.orgId, orgId));
    await recordAudit(tx, {
      orgId,
      actorUserId: null,
      action: 'billing.manual_plan_granted',
      targetType: 'billing',
      targetId: orgId,
      data: { plan, via: 'admin-cli' },
    });
    return { changed: true };
  });
}

/** 個別の契約をやめる（決済サービスの契約があればその状態に戻す） */
export async function revokeManualPlan(db: Database, orgId: string): Promise<{ changed: boolean }> {
  const changed = await withSystem(db, async (tx) => {
    const a = await lockAccount(tx, orgId);
    if (a.source !== 'manual') return false;
    await tx
      .update(billingAccounts)
      .set({ source: 'stripe', plan: 'free', manualNote: null, updatedAt: new Date() })
      .where(eq(billingAccounts.orgId, orgId));
    await recordAudit(tx, {
      orgId,
      actorUserId: null,
      action: 'billing.manual_plan_revoked',
      targetType: 'billing',
      targetId: orgId,
      data: { via: 'admin-cli' },
    });
    return true;
  });
  if (changed && billingManaged()) await syncCustomer(db, { orgId }, 'manual_revoked');
  return { changed };
}

/**
 * 照合：決済サービスの顧客を持つすべての組織の状態を取り直し、記録との差を報告する。
 * 差は取り直した値で直す（Webhook の取りこぼしの回復）。
 */
export async function reconcileBilling(
  db: Database,
  opts: { orgId?: string } = {},
): Promise<{
  checked: number;
  mismatched: SyncResult[];
  failed: { orgId: string; error: string }[];
}> {
  if (!billingManaged()) return { checked: 0, mismatched: [], failed: [] };
  const accounts = await withSystem(db, (tx) =>
    tx
      .select({ orgId: billingAccounts.orgId })
      .from(billingAccounts)
      .where(
        and(
          sql`${billingAccounts.stripeCustomerId} is not null`,
          eq(billingAccounts.source, 'stripe'),
          isNull(billingAccounts.purgedAt),
          opts.orgId ? eq(billingAccounts.orgId, opts.orgId) : undefined,
        ),
      ),
  );
  const mismatched: SyncResult[] = [];
  const failed: { orgId: string; error: string }[] = [];
  for (const a of accounts) {
    try {
      const r = await syncCustomer(db, { orgId: a.orgId }, 'reconcile');
      if (r.changed.length || r.duplicatesCanceled.length) mismatched.push(r);
    } catch (err) {
      failed.push({ orgId: a.orgId, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { checked: accounts.length, mismatched, failed };
}

// ---------------------------------------------------------------------------
// 毎日の照合（ワーカーの起動時に今日の分を積み、終わったら翌日の分を積む）
// ---------------------------------------------------------------------------

export const BILLING_RECONCILE_JOB = 'billing.reconcile';

/** 日本時間の日付（YYYY-MM-DD）と、その日の 4:17（照合の時刻） */
function reconcileSlot(base: Date): { day: string; runAt: Date } {
  const jst = new Date(base.getTime() + 9 * 3_600_000);
  const day = jst.toISOString().slice(0, 10);
  const runAt = new Date(`${day}T04:17:00+09:00`);
  return { day, runAt };
}

/** 照合の予定を積む（同じ日の分は1件にまとまる）。契約を管理しない配備では何もしない */
export async function scheduleDailyReconcile(db: Database | Tx, after = new Date()) {
  if (!billingManaged()) return null;
  let slot = reconcileSlot(after);
  if (slot.runAt <= after) slot = reconcileSlot(new Date(after.getTime() + 86_400_000));
  const { job } = await enqueueJob(db, {
    type: BILLING_RECONCILE_JOB,
    payload: { day: slot.day },
    idempotencyKey: `reconcile:${slot.day}`,
    runAt: slot.runAt,
    maxAttempts: 3,
    timeoutMs: 30 * 60_000,
  });
  return job;
}

export const billingReconcileHandler: JobHandler = {
  type: BILLING_RECONCILE_JOB,
  async run({ db }) {
    const r = await reconcileBilling(db);
    if (r.mismatched.length || r.failed.length) {
      log.warn('billing.reconcile_mismatch', {
        checked: r.checked,
        mismatched: r.mismatched.length,
        failed: r.failed.length,
      });
      await withSystem(db, (tx) =>
        notifyOperators(
          tx,
          'billing.reconcile',
          `契約の照合で差がありました（${r.mismatched.length}件、失敗 ${r.failed.length}件）`,
          [
            `照合した組織：${r.checked}件。決済サービスの状態に合わせて直しました。`,
            ...r.mismatched.map(
              (m) => `差 ${m.orgId}：${m.changed.join(', ')}（${m.from} → ${m.to}）`,
            ),
            ...r.failed.map((f) => `失敗 ${f.orgId}：${f.error}`),
            '通知（Webhook）の取りこぼしが続く場合は、決済サービスの Webhook の配信状況を確認してください。',
          ].join('\n'),
        ),
      );
    }
    await withSystem(db, (tx) => scheduleDailyReconcile(tx, new Date(Date.now() + 60_000)));
    return { checked: r.checked, mismatched: r.mismatched.length, failed: r.failed.length };
  },
};

export const _test = { applySubscription, reconcileSlot };
