/**
 * 契約・請求（M08）。
 *
 * - 申込は決済サービスの決済画面（Checkout）、支払い方法・請求書は決済サービスの管理画面（Customer Portal）で行う。
 *   カード情報はこのアプリに届かない。
 * - 決済サービスの通知（Webhook）は内容を信用せず、最新の状態を API で取り直して反映する。
 *   同じ通知の再送・順序の逆転があっても、最後に反映されるのは決済サービスの最新の状態になる。
 * - Whatever asks Stripe about one organization takes turns (withBillingLease). Nothing in the database waits for Stripe:
 *   no transaction is open and no row is locked until it has answered.
 * - 二重の申込は「申込中の決済画面は組織に1つ」で防ぎ、それでも有料の契約が2つできたら後から来た方を取り消して返金する。
 * - A change to a higher plan happens at once and is prorated. A change to a lower plan, or from yearly to monthly,
 *   waits for the end of the period the customer has paid for (T-100).
 * - The card chosen last is the one that is charged, wherever it was chosen, and it pays what is open at once (T-106).
 */
import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { formatDateTime } from '@/i18n/format';
import { isUiLocale, type UiLocale } from '@/i18n/locales';
import { onlyMembersOver, overLimitText, planLabel, type OverLimit } from '@/i18n/plan-text';
import type { Translate } from '@/i18n/t';
import { inLanguage } from '@/lib/public-pages';
import { orgReturnPath } from '@/lib/return-path';
import { can } from '../authz';
import { billingManaged, freeAiYen, stripeClient } from '../billing/connection';
import {
  computeEntitlements,
  loadEntitlements,
  STATE_LABELS,
  type ContractState,
  type Entitlements,
} from '../billing/entitlements';
import { isHandledStripeEvent } from '../billing/events';
import {
  IN_JOB,
  IN_REQUEST,
  leased,
  withBillingLease,
  type BillingLease,
  type Patience,
} from '../billing/lease';
import { STRIPE_PRODUCTS } from '../billing/list-prices';
import {
  BILLING_INTERVALS,
  isBillingInterval,
  isPaidPlanKey,
  offeredLimits,
  PAID_PLAN_KEYS,
  parseLimitOverrides,
  PLAN_KEYS,
  planChangeTiming,
  PLANS,
  type BillingInterval,
  type LimitOverrides,
  type PaidPlanKey,
  type PlanChangeTiming,
  type PlanKey,
  type PlanLimits,
  type ShownLimits,
} from '../billing/plans';
import {
  getPlanPrices,
  planForPrice,
  pricesOf,
  sellablePrice,
  unlistedContractPrice,
} from '../billing/prices';
import {
  invoiceSubscriptionId,
  scheduledPrice,
  StripeApiError,
  subscriptionEndsAt,
  subscriptionPeriod,
  subscriptionScheduleId,
  type StripeCheckoutSession,
  type StripeClient,
  type StripeInvoice,
  type StripePrice,
  type StripeSubscription,
} from '../billing/stripe';
import { usageCounts, type UsageCounts } from '../billing/usage';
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
import { planErrorText, refusal } from '../i18n-errors';
import { enqueueJob } from '../jobs/queue';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import { queueEmail } from '../mail';
import {
  billingMail,
  EVEN_IF_STOPPED,
  type BillingMailFacts,
  type BillingMailKind,
} from '../mail/billing';
import { raiseOpsAlert } from '../ops/alerts';
import { translatorFor } from '../texts';
import { recordAudit } from './audit';
import { holdOrg, inOrg, requirePermission, type OrgContext } from './context';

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

/**
 * What the current usage exceeds on a plan (checked before a change to a lower plan). Languages are not part of it:
 * a site keeps the languages it has, only adding more is limited.
 */
export function overLimits(plan: PlanKey, usage: UsageCounts): OverLimit[] {
  const l = PLANS[plan].limits;
  const storageMb = usage.storageBytes / 1024 / 1024;
  const all: OverLimit[] = [
    { limit: 'sites', current: usage.sites, max: l.sites },
    { limit: 'customDomains', current: usage.customDomains, max: l.customDomains },
    { limit: 'members', current: usage.members, max: l.members },
    { limit: 'storageMb', current: Math.ceil(storageMb), max: l.storageMb },
  ];
  return all.filter((o) => (o.limit === 'storageMb' ? storageMb : o.current) > o.max);
}

/** The lowest plan on sale that holds the usage. null: only an individual contract does */
const fittingPlan = (usage: UsageCounts): PaidPlanKey | null =>
  PAID_PLAN_KEYS.find((plan) => overLimits(plan, usage).length === 0) ?? null;

/**
 * After the end of a contract: whether a plan on sale holds the usage, if need be with fewer members. Otherwise only an
 * individual contract brings the organization back.
 */
const canSubscribeAgain = (usage: UsageCounts) =>
  PAID_PLAN_KEYS.some((plan) => onlyMembersOver(overLimits(plan, usage)));

/**
 * Refuses a plan that is too small for the usage. After the end of a contract only members can be reduced. If more is
 * over the limits there, the error does not ask to reduce it and names the plan that holds everything.
 */
function assertHolds(plan: PlanKey, usage: UsageCounts, state: ContractState) {
  const over = overLimits(plan, usage);
  if (over.length === 0) return;
  const requiredPlan = fittingPlan(usage) ?? 'enterprise';
  const stuck = state === 'ended' && !onlyMembersOver(over);
  const details = { plan, over, ...(stuck && { requiredPlan }) };
  throw conflict('over_plan_limits', planErrorText('ja', 'over_plan_limits', details)!, details);
}

/** Before something is changed at Stripe */
const assertFits = async (ctx: OrgContext, plan: PlanKey, state: ContractState) =>
  assertHolds(plan, await inOrg(ctx, (tx) => usageCounts(tx, ctx.orgId)), state);

const PAID_STATES: readonly ContractState[] = ['active', 'canceling', 'past_due', 'restricted'];

/** The contract is set to end. While a payment is open, the state speaks only of that */
const isEnding = (a: BillingAccount | null, e: Entitlements) =>
  PAID_STATES.includes(e.state) && !!a?.cancelAtPeriodEnd;

// ---------------------------------------------------------------------------
// 契約の表示
// ---------------------------------------------------------------------------

function accountView(a: BillingAccount | null, e: Entitlements, freeAi: number | null) {
  return {
    state: e.state,
    stateLabel: STATE_LABELS[e.state],
    plan: e.plan,
    planName: PLANS[e.plan].name,
    interval: e.interval,
    source: e.source,
    limits: shownLimits(e, freeAi),
    features: e.features,
    canGrow: e.canGrow,
    readOnly: e.readOnly,
    servesPublicSites: e.servesPublicSites,
    periodEnd: e.periodEnd,
    graceUntil: e.graceUntil,
    endedAt: e.endedAt,
    purgeAfter: e.purgeAfter,
    purged: e.purged,
    cancelAtPeriodEnd: isEnding(a, e),
    /** The owner chose to continue on Free when the paid contract ends */
    freeAfterEnd: a?.freeAfterEnd ?? false,
    /** A change that waits for the end of the current period */
    scheduled:
      a?.scheduledPlan && a.scheduledInterval && a.scheduledAt
        ? { plan: a.scheduledPlan, interval: a.scheduledInterval, at: a.scheduledAt }
        : null,
    hasPaymentAccount: !!a?.stripeCustomerId,
    syncedAt: a?.syncedAt ?? null,
  };
}

/** AI in a Free organization needs the allowance of the person who asks (D-13) */
function shownLimits({ state, limits }: Entitlements, freeAi: number | null): ShownLimits {
  if (freeAi === null) return { ...limits, aiMonthlyBudgetYen: null };
  return state === 'free' && freeAi === 0 ? { ...limits, aiMonthlyBudgetYen: 0 } : limits;
}

export type BillingAccountView = ReturnType<typeof accountView>;
export type BillingOverview = Awaited<ReturnType<typeof getBillingOverview>>;

export async function getBillingOverview(ctx: OrgContext) {
  requirePermission(ctx, 'org.view');
  const config = getConfig();
  // 請求書（一覧・金額・ダウンロードのリンク）は所有者・管理者だけ（D-14）。他の役割には返さない
  const canViewInvoices = can(ctx.role, 'billing.view');
  const { account, entitlements, usage, owners, invoices } = await inOrg(ctx, async (tx) => {
    const [account] = await tx
      .select()
      .from(billingAccounts)
      .where(eq(billingAccounts.orgId, ctx.orgId));
    const entitlements = await loadEntitlements(tx, ctx.orgId, config);
    const usage = await usageCounts(tx, ctx.orgId);
    const owners = await tx
      .select({ name: users.displayName })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.orgId, ctx.orgId), eq(memberships.role, 'owner')))
      .orderBy(memberships.createdAt);
    const invoices = canViewInvoices
      ? await tx
          .select()
          .from(billingInvoices)
          .where(eq(billingInvoices.orgId, ctx.orgId))
          .orderBy(desc(billingInvoices.issuedAt))
          .limit(24)
      : null;
    return { account: account ?? null, entitlements, usage, owners, invoices };
  });
  const { interval } = entitlements;
  const [prices, ownPrice] = await Promise.all([
    getPlanPrices(config),
    unlistedContractPrice({ priceId: account?.stripePriceId, interval }, config),
  ]);
  const pricesFor = (key: PlanKey) => {
    const listed = pricesOf(key, prices);
    return listed && interval && ownPrice && key === entitlements.plan
      ? { ...listed, [interval]: ownPrice }
      : listed;
  };
  const freeAi = freeAiYen(config);
  return {
    managed: billingManaged(config),
    canManage: can(ctx.role, 'billing.manage'),
    /** Whom a member without that permission can ask */
    owners: owners.map((o) => o.name),
    account: accountView(account, entitlements, freeAi),
    usage,
    retentionDays: config.BILLING_RETENTION_DAYS,
    graceDays: config.BILLING_GRACE_DAYS,
    fittingPlan: fittingPlan(usage),
    plans: PLAN_KEYS.map((key) => ({
      key,
      name: PLANS[key].name,
      // A customer sees the limits agreed with them. Free is shown as it is offered: after the end of a contract the
      // organization counts as Free too, but without AI
      limits:
        key === entitlements.plan && key !== 'free'
          ? shownLimits(entitlements, freeAi)
          : offeredLimits(key, freeAi),
      features: PLANS[key].features,
      /** null: no list price (Free costs nothing, Enterprise is an individual contract) */
      prices: pricesFor(key),
      /** 今の利用量で収まらない項目（申込と、下位への変更の前に減らすもの） */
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

/** 契約の行を作り、ロックして返す. Only for changes that need nothing from Stripe: those that do take a lease */
async function lockAccount(tx: Tx, orgId: string): Promise<BillingAccount> {
  await holdOrg(tx, orgId);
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

/** Who acts, as far as Stripe needs to know: where receipts go and in which language */
type BillingContext = OrgContext & { userEmail?: string; locale?: UiLocale };

const PaidPlan = z.custom<PaidPlanKey>(isPaidPlanKey, { message: 'プランを選んでください' });
const Interval = z.enum(BILLING_INTERVALS, { message: '支払いの間隔を選んでください' });

const CheckoutInput = z.object({
  plan: PaidPlan,
  interval: Interval.default('month'),
  /** The page of this organization to go back to. An address we cannot use never blocks a purchase */
  returnTo: z.string().max(500).optional().catch(undefined),
});

const manualContract = () =>
  conflict(
    'manual_contract',
    'この組織は個別の契約です。プランの変更・解約は運営者にお問い合わせください',
  );
const notSubscribed = () =>
  conflict('not_subscribed', '有料の契約がありません。プランを申し込んでください');
const dataDeleted = () =>
  conflict(
    'contract_purged',
    'この組織のデータは保持期間を過ぎたため削除しました。新しい組織を作成してください',
  );
/** From the planned time on the deletion may be running, so nothing new can begin */
const contentIsGone = (a: BillingAccount) =>
  a.purgedAt !== null || (a.purgeAfter !== null && a.purgeAfter <= new Date());
const checkoutCompleted = () =>
  conflict('checkout_completed', 'お申し込みは完了しています。反映まで少しお待ちください');

/** An organization that is about to be deleted takes no new contract */
async function assertNotDeleting(tx: Tx, orgId: string) {
  const [deletion] = await tx
    .select({ at: organizations.deletionScheduledFor })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  if (deletion?.at)
    throw conflict(
      'org_deletion_scheduled',
      '組織の削除が予定されているため、申し込めません。続けて使う場合は、先に「組織の設定」から削除を取り消してください',
    );
}

async function orgAndSlug(tx: Tx, orgId: string) {
  const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
  if (!org) throw notFound('組織');
  return org;
}

const appUrl = (path: string) => `${getConfig().APP_BASE_URL.replace(/\/$/, '')}${path}`;
const billingPageUrl = (slug: string) => appUrl(`/app/${slug}/billing`);
const inquiryUrl = (locale: UiLocale) => appUrl(inLanguage(locale, '/enterprise'));

/** 有料プランを申し込む（決済サービスの決済画面の URL を返す） */
export async function startCheckout(ctx: BillingContext, input: unknown) {
  requirePermission(ctx, 'billing.manage');
  const { plan, interval, returnTo } = CheckoutInput.parse(input);
  const locale = ctx.locale ?? 'ja';
  const config = getConfig();
  stripeClient(config); // Throws in a deployment without payments
  try {
    const price = await sellablePrice(plan, interval, config);
    return await withBillingLease(ctx.db, ctx.orgId, IN_REQUEST, async (lease) => {
      const { account, stripe } = lease;
      const e = entitlementsOf(account, config);
      if (account.source === 'manual') throw manualContract();
      if (['active', 'canceling', 'past_due', 'restricted'].includes(e.state))
        throw conflict(
          'already_subscribed',
          'すでに有料の契約があります。プランの変更・支払い方法の更新は「契約・請求」から行ってください',
        );
      if (contentIsGone(account)) throw dataDeleted();
      const org = await inOrg(ctx, async (tx) => {
        await assertNotDeleting(tx, ctx.orgId);
        return orgAndSlug(tx, ctx.orgId);
      });
      // The rule of every other way down: a contract that ended must not come back smaller with everything still in it
      await assertFits(ctx, plan, e.state);
      const page = billingPageUrl(org.slug);
      const back = orgReturnPath(returnTo, org.slug);
      const successUrl = back
        ? `${page}/return?session_id={CHECKOUT_SESSION_ID}&to=${encodeURIComponent(back)}`
        : `${page}?checkout=success&session_id={CHECKOUT_SESSION_ID}`;

      const close = async (session: StripeCheckoutSession) => {
        if ((await endSession(stripe, session)).status !== 'complete') return;
        // 決済画面での支払いが先に済んでいた：通知を待たずに取り直す
        await syncAccount(lease, session.customer, 'checkout_completed').catch(() => null);
        throw checkoutCompleted();
      };
      // 申込中の決済画面があれば使い回す（同じ組織から2つ申し込めないようにする）
      if (account.checkoutSessionId) {
        const s = await stripe.retrieveCheckoutSession(account.checkoutSessionId);
        const fresh = s.status === 'open' && s.url && s.expires_at * 1000 > Date.now() + 5 * 60_000;
        const same =
          account.checkoutPlan === plan &&
          account.checkoutInterval === interval &&
          s.metadata?.price === price.id &&
          s.success_url === successUrl;
        if (fresh && same) return { url: s.url!, reused: true };
        await close(s);
      }

      let customerId = account.stripeCustomerId;
      if (customerId) {
        // An answer of Stripe that never arrived may have left a page that we do not know about
        for (const s of await stripe.listOpenCheckoutSessions(customerId)) await close(s);
      } else {
        const who = { name: org.name, email: ctx.userEmail, orgId: ctx.orgId, locale };
        const c = await stripe.createCustomer(
          who,
          // Stripe refuses a repeated key with other parameters, so another owner or language needs another key
          `customer:${ctx.orgId}:${createHash('sha256').update(JSON.stringify(who)).digest('hex').slice(0, 16)}`,
        );
        customerId = c.id;
        await lease.write((tx) =>
          tx
            .update(billingAccounts)
            .set({ stripeCustomerId: c.id, updatedAt: new Date() })
            .where(eq(billingAccounts.orgId, ctx.orgId)),
        );
      }
      const session = await stripe.createCheckoutSession(
        {
          customer: customerId,
          price: price.id,
          orgId: ctx.orgId,
          plan,
          interval,
          successUrl,
          cancelUrl: back ? appUrl(back) : `${page}?checkout=canceled`,
          locale,
          submitNote: translatorFor(locale)(`org.billing.checkoutTerms.${interval}`),
          taxRateId: config.STRIPE_TAX_RATE_ID,
        },
        `checkout:${ctx.orgId}:${randomUUID()}`,
      );
      if (!session.url)
        throw new AppError(502, 'billing_provider_error', '決済画面を作れませんでした');
      try {
        await lease.write(async (tx) => {
          await tx
            .update(billingAccounts)
            .set({
              checkoutSessionId: session.id,
              checkoutPlan: plan,
              checkoutInterval: interval,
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
            data: { plan, interval },
          });
        });
      } catch (err) {
        // Nobody may pay on a page that we have not noted down
        await stripe.expireCheckoutSession(session.id).catch(() => null);
        throw err;
      }
      return { url: session.url, reused: false };
    });
  } catch (err) {
    throw stripeFailure(err);
  }
}

/** Closes a payment page that is still open. @returns its state: somebody may have paid just before */
async function endSession(client: StripeClient, session: StripeCheckoutSession) {
  if (session.status !== 'open') return session;
  try {
    return await client.expireCheckoutSession(session.id);
  } catch (err) {
    const now = await client.retrieveCheckoutSession(session.id);
    if (now.status === 'open') throw err;
    return now;
  }
}

const NO_CHECKOUT = {
  checkoutSessionId: null,
  checkoutPlan: null,
  checkoutInterval: null,
  checkoutExpiresAt: null,
} as const satisfies Partial<typeof billingAccounts.$inferInsert>;

/**
 * Before an organization or its content is deleted. Whoever pays on a page that is still open would have a subscription
 * without an organization, which nobody could cancel here. So the page is closed first, and a payment that has been made
 * is taken over: it speaks against the deletion.
 */
export async function closeCheckout(
  db: Database,
  orgId: string,
  patience: Patience,
): Promise<void> {
  if (!billingManaged()) return;
  if (!(await withSystem(db, (tx) => checkoutIsOpen(tx, [orgId])))) return;
  try {
    await withBillingLease(db, orgId, patience, async (lease) => {
      const id = lease.account.checkoutSessionId;
      if (!id) return;
      const session = await lease.stripe.retrieveCheckoutSession(id).catch((err: unknown) => {
        // For example after a change of the Stripe account: nobody can pay there
        if (err instanceof StripeApiError && err.status === 404) return null;
        throw err;
      });
      const ended = session && (await endSession(lease.stripe, session));
      if (ended?.status === 'complete')
        await syncAccount(lease, ended.customer, 'checkout_completed');
      await lease.write((tx) =>
        tx
          .update(billingAccounts)
          .set({ ...NO_CHECKOUT, updatedAt: new Date() })
          .where(and(eq(billingAccounts.orgId, orgId), eq(billingAccounts.checkoutSessionId, id))),
      );
    });
  } catch (err) {
    throw stripeFailure(err);
  }
}

/**
 * Whether somebody could pay for one of these organizations, now or as soon as an operation is through that is at work
 * at Stripe. For a decision that has to hold, the transaction has to lock the accounts first.
 */
export async function checkoutIsOpen(tx: Tx, orgIds: string[]): Promise<boolean> {
  if (!billingManaged() || orgIds.length === 0) return false;
  const open = await tx.$count(
    billingAccounts,
    and(
      inArray(billingAccounts.orgId, orgIds),
      or(isNotNull(billingAccounts.checkoutSessionId), leased),
    ),
  );
  return open > 0;
}

/** 決済画面から戻ったとき：通知を待たずに状態を取り直す */
export async function confirmCheckout(ctx: OrgContext, sessionIdRaw: unknown) {
  requirePermission(ctx, 'org.view');
  const sessionId = z
    .string()
    .regex(/^cs_[A-Za-z0-9_]+$/)
    .parse(sessionIdRaw);
  try {
    const s = await stripeClient().retrieveCheckoutSession(sessionId);
    if (s.client_reference_id !== ctx.orgId) throw notFound('お申し込み');
    if (s.status === 'complete' && s.customer) {
      const ref = { orgId: ctx.orgId, customerId: s.customer };
      await syncCustomer(ctx.db, ref, 'checkout_return', IN_REQUEST);
    }
    return { status: s.status, plan: isPaidPlanKey(s.metadata?.plan) ? s.metadata.plan : null };
  } catch (err) {
    throw stripeFailure(err);
  }
}

async function liveSubscription(client: StripeClient, account: BillingAccount) {
  if (!account.stripeSubscriptionId) return null;
  return client.retrieveSubscription(account.stripeSubscriptionId);
}

// --- Change of plan or interval (T-100) ---

const ChangeInput = z.object({
  plan: PaidPlan,
  /** Without it: the interval stays */
  interval: Interval.optional(),
});
const ConfirmedChange = ChangeInput.extend({
  /** What the customer saw and confirmed (from the preview) */
  mode: z.enum(['immediate', 'period_end']).optional(),
  prorationDate: z.number().int().positive().optional(),
  /** The same value for every attempt of one confirmation */
  requestId: z.string().min(8).max(64).optional(),
});

/** How long a previewed amount can be confirmed */
const PREVIEW_VALID_SEC = 15 * 60;

interface PlannedChange {
  mode: PlanChangeTiming;
  from: { plan: PaidPlanKey; interval: BillingInterval };
  to: { plan: PaidPlanKey; interval: BillingInterval };
  price: Awaited<ReturnType<typeof sellablePrice>>;
  sub: StripeSubscription;
}

/**
 * Check that the change is possible and find out when it takes effect. The preview and the change both go through
 * here. null: the organization has this plan already, or the same change is scheduled already.
 */
async function planChange(
  ctx: OrgContext,
  account: BillingAccount | null,
  wanted: z.output<typeof ChangeInput>,
  config: AppConfig,
  client: StripeClient,
): Promise<PlannedChange | null> {
  const e = entitlementsOf(account, config);
  if (account?.source === 'manual') throw manualContract();
  const unpaid = () =>
    conflict(
      'payment_required',
      'お支払いが確認できていないため、プランを変更できません。先に支払い方法を更新してください',
    );
  const ending = () =>
    conflict(
      'cancel_scheduled',
      '解約の予約があるため、プランを変更できません。先に解約の予約を取り消してください',
    );
  if (e.state === 'past_due' || e.state === 'restricted') throw unpaid();
  if (e.state === 'canceling') throw ending();
  if (!account || e.state !== 'active' || !isPaidPlanKey(e.plan)) throw notSubscribed();

  const current = { plan: e.plan, interval: account.billingInterval ?? 'month' };
  const to = { plan: wanted.plan, interval: wanted.interval ?? current.interval };
  const same = (a: { plan: PlanKey; interval: BillingInterval }) =>
    a.plan === to.plan && a.interval === to.interval;
  if (same(current)) return null;
  if (account.scheduledPlan === to.plan && account.scheduledInterval === to.interval) return null;
  await assertFits(ctx, to.plan, e.state);

  const price = await sellablePrice(to.plan, to.interval, config);
  const sub = await liveSubscription(client, account);
  if (!sub) throw notSubscribed();
  // From here on the subscription at Stripe counts: a notification to us may still be on its way
  if (subscriptionEndsAt(sub)) throw ending();
  if (sub.status !== 'active' && sub.status !== 'trialing') throw unpaid();
  const from = planForPrice(sub.items.data[0]?.price.id, config) ?? current;
  if (same(from)) return null;
  return { mode: planChangeTiming(from, to), from, to, price, sub };
}

export interface PlanChangePreview {
  mode: PlanChangeTiming;
  from: { plan: PaidPlanKey; interval: BillingInterval };
  to: { plan: PaidPlanKey; interval: BillingInterval };
  currency: string;
  /** Charged on confirmation, calculated by Stripe */
  dueNow: number;
  /** Value of the unused time on the current plan. `dueNow` already has it deducted */
  credit: number;
  /** What is left of the credit after `dueNow`. Stripe deducts it from the next invoices */
  creditLeft: number;
  /** When the new plan applies */
  effectiveAt: Date;
  next: { amount: number; at: Date | null };
  /** To be sent back with the confirmation, so that Stripe charges the amount shown here */
  prorationDate: number | null;
}

/** What a change costs now and when it takes effect. Nothing is changed. null: there is nothing to change */
export async function previewPlanChange(
  ctx: OrgContext,
  input: unknown,
): Promise<PlanChangePreview | null> {
  requirePermission(ctx, 'billing.manage');
  const wanted = ChangeInput.parse(input);
  const config = getConfig();
  const client = stripeClient(config);
  try {
    const [account] = await inOrg(ctx, (tx) =>
      tx.select().from(billingAccounts).where(eq(billingAccounts.orgId, ctx.orgId)),
    );
    const c = await planChange(ctx, account ?? null, wanted, config, client);
    if (!c) return null;
    const { mode, from, to, price, sub } = c;
    const periodEnd = subscriptionPeriod(sub).end;
    if (mode === 'period_end')
      return {
        mode,
        from,
        to,
        currency: price.currency,
        dueNow: 0,
        credit: 0,
        creditLeft: 0,
        effectiveAt: periodEnd ?? new Date(),
        next: { amount: price.amount, at: periodEnd },
        prorationDate: null,
      };
    const prorationDate = Math.floor(Date.now() / 1000);
    const restartPeriod = to.interval !== from.interval;
    const inv = await client.previewPriceChange(sub, {
      price: price.id,
      ...to,
      restartPeriod,
      prorationDate,
    });
    const lines = inv.lines?.data ?? [];
    const lastPaidDay = Math.max(0, ...lines.map((l) => (l.amount > 0 ? l.period.end : 0)));
    return {
      mode,
      from,
      to,
      currency: inv.currency,
      dueNow: inv.amount_due,
      credit: -lines.reduce((sum, l) => sum + Math.min(0, l.amount), 0),
      creditLeft: Math.max(0, -inv.total),
      effectiveAt: new Date(prorationDate * 1000),
      next: {
        amount: price.amount,
        at: restartPeriod && lastPaidDay ? new Date(lastPaidDay * 1000) : periodEnd,
      },
      prorationDate,
    };
  } catch (err) {
    throw stripeFailure(err);
  }
}

/** The customer confirmed something that no longer holds: show the new amount instead of charging it */
function assertStillPreviewed(c: PlannedChange, wanted: z.output<typeof ConfirmedChange>) {
  const now = Math.floor(Date.now() / 1000);
  const start = Math.floor((subscriptionPeriod(c.sub).start?.getTime() ?? 0) / 1000);
  const p = wanted.prorationDate;
  const otherMode = wanted.mode !== undefined && wanted.mode !== c.mode;
  const old = p !== undefined && (p < now - PREVIEW_VALID_SEC || p > now + 60 || p < start);
  if (otherMode || old)
    throw conflict(
      'preview_expired',
      '金額を確かめてから時間がたったか、契約が変わりました。もう一度、金額を確かめてください',
    );
}

/**
 * Changes a contract at Stripe and takes over what came of it, so that the answer shows the new state without waiting
 * for the notification
 */
async function changeContract(
  ctx: OrgContext,
  reason: string,
  change: (lease: BillingLease) => Promise<void>,
) {
  try {
    await withBillingLease(ctx.db, ctx.orgId, IN_REQUEST, async (lease) => {
      await change(lease);
      await syncAccount(lease, null, reason);
    });
  } catch (err) {
    throw stripeFailure(err);
  }
  return getBillingOverview(ctx);
}

const auditBilling = (tx: Tx, ctx: OrgContext, action: string, data?: Record<string, unknown>) =>
  recordAudit(tx, {
    orgId: ctx.orgId,
    actorUserId: ctx.userId,
    action,
    targetType: 'billing',
    targetId: ctx.orgId,
    data,
  });

/**
 * プランを変更する（上位は日割りで差額をすぐに請求、下位と年払い→月払いは期間の終わりから。
 * 下位のプランは今の利用量が収まるときだけ）
 */
export async function changePlan(ctx: OrgContext, input: unknown) {
  requirePermission(ctx, 'billing.manage');
  const wanted = ConfirmedChange.parse(input);
  const requestId = wanted.requestId ?? randomUUID();
  const config = getConfig();
  return changeContract(ctx, 'plan_change', async (lease) => {
    const { account, stripe } = lease;
    const c = await planChange(ctx, account, wanted, config, stripe);
    if (!c) return;
    assertStillPreviewed(c, wanted);
    const { mode, from, to, price, sub } = c;
    const key = `${sub.id}:${to.plan}:${to.interval}:${requestId}`;
    if (mode === 'period_end') {
      await stripe.schedulePriceChange(sub, { price: price.id, ...to }, `schedule:${key}`);
    } else {
      await releaseAttachedSchedule(stripe, sub);
      // The customer may come straight from the portal, before the notification about the new card
      await alignCard(stripe, account, sub);
      const prorationDate = wanted.prorationDate ?? Math.floor(Date.now() / 1000);
      const updated = await stripe.changePrice(
        sub,
        { price: price.id, ...to, restartPeriod: to.interval !== from.interval, prorationDate },
        `change:${key}:${prorationDate}`,
      );
      // 支払いが済まなかった変更は決済サービス側で保留になり、プランは変わらない
      const applied = planForPrice(updated.items.data[0]?.price.id, config);
      if (applied?.plan !== to.plan || applied.interval !== to.interval) {
        // Stripe holds an unpaid invoice now, and a scheduled change is gone: show both without waiting for the
        // notification
        await syncAccount(lease, null, 'plan_change_unpaid').catch(() => null);
        const invoice = typeof updated.latest_invoice === 'object' ? updated.latest_invoice : null;
        throw new AppError(
          402,
          'plan_change_payment_failed',
          '差額のお支払いが完了しなかったため、プランは変わっていません。支払い方法を確認してください',
          // The page where the owner can pay with another card or confirm the payment with the bank
          { payUrl: invoice?.hosted_invoice_url ?? null },
        );
      }
    }
    await lease.write((tx) =>
      auditBilling(tx, ctx, 'billing.plan_change_requested', {
        from: from.plan,
        fromInterval: from.interval,
        to: to.plan,
        toInterval: to.interval,
        mode,
      }),
    );
  });
}

/** Stripe refuses a direct change of the end date, and a scheduled change would come back later: let go of it first */
async function releaseAttachedSchedule(client: StripeClient, sub: StripeSubscription) {
  const id = subscriptionScheduleId(sub);
  if (id) await client.releaseSchedule(id, `release:${id}`);
}

/** Withdraw a change that waits for the end of the period. The current plan simply continues */
export async function withdrawPlanChange(ctx: OrgContext) {
  requirePermission(ctx, 'billing.manage');
  return changeContract(ctx, 'plan_change_withdrawn', async ({ account, stripe, write }) => {
    if (account.source === 'manual') throw manualContract();
    if (!account.scheduledAt)
      throw conflict('change_not_scheduled', '予約したプランの変更はありません');
    const sub = await liveSubscription(stripe, account);
    if (!sub) throw notSubscribed();
    await releaseAttachedSchedule(stripe, sub);
    await write((tx) =>
      auditBilling(tx, ctx, 'billing.plan_change_withdrawn', {
        plan: account.scheduledPlan,
        interval: account.scheduledInterval,
      }),
    );
  });
}

/**
 * 期間の終わりで解約する（cancel=false で予約を取り消す）.
 *
 * `continueFree`: move to Free when the contract ends instead of closing the public sites (T-101). It needs a usage that
 * fits Free, now and again at the end. While a cancellation is scheduled, calling this again changes only this choice.
 */
export async function setCancellation(
  ctx: OrgContext,
  cancel: boolean,
  opts: { continueFree?: boolean } = {},
) {
  requirePermission(ctx, 'billing.manage');
  const config = getConfig();
  const continueFree = cancel && (opts.continueFree ?? false);
  return changeContract(ctx, cancel ? 'cancel' : 'resume', async (lease) => {
    const { account, stripe } = lease;
    const e = entitlementsOf(account, config);
    const ending = isEnding(account, e);
    if (account.source === 'manual') throw manualContract();
    if (
      cancel &&
      ending &&
      (opts.continueFree === undefined || account.freeAfterEnd === continueFree)
    )
      return;
    if (!cancel && !ending) throw conflict('not_canceling', '解約の予約はありません');
    if (cancel && !PAID_STATES.includes(e.state))
      throw conflict('not_subscribed', '解約できる有料の契約がありません');
    if (continueFree) await assertFits(ctx, 'free', e.state);

    const record = (action: string) =>
      lease.write(async (tx) => {
        if (cancel)
          await tx
            .update(billingAccounts)
            .set({ freeAfterEnd: continueFree, updatedAt: new Date() })
            .where(eq(billingAccounts.orgId, ctx.orgId));
        await auditBilling(tx, ctx, action, cancel ? { continueFree } : undefined);
      });
    if (cancel && ending) return record('billing.after_end_changed');

    const sub = await liveSubscription(stripe, account);
    if (!sub) throw notSubscribed();
    if (cancel) {
      await releaseAttachedSchedule(stripe, sub);
      await stripe.setCancelAtPeriodEnd(sub.id, true, `cancel:${sub.id}:true:${randomUUID()}`);
    } else if (sub.cancel_at_period_end) {
      await stripe.setCancelAtPeriodEnd(sub.id, false, `cancel:${sub.id}:false:${randomUUID()}`);
    } else if (sub.cancel_at) {
      // Set in the Stripe Dashboard: only the end date is there to remove
      await stripe.clearCancelAt(sub.id, `cancel:${sub.id}:clear:${randomUUID()}`);
    }
    await record(cancel ? 'billing.cancel_requested' : 'billing.cancel_withdrawn');
  });
}

/**
 * After the paid contract has ended: continue on Free if the usage fits (T-101). Public sites come back and the planned
 * deletion is off. Until the data is deleted the owner can decide this at any time.
 */
export async function continueOnFree(ctx: OrgContext) {
  requirePermission(ctx, 'billing.manage');
  const config = getConfig();
  await inOrg(ctx, async (tx) => {
    const account = await lockAccount(tx, ctx.orgId);
    const e = entitlementsOf(account, config);
    if (e.state !== 'ended') throw conflict('not_ended', '契約は終わっていません');
    if (contentIsGone(account)) throw dataDeleted();
    await assertNotDeleting(tx, ctx.orgId);
    assertHolds('free', await usageCounts(tx, ctx.orgId), e.state);
    await tx
      .update(billingAccounts)
      .set({ ...FREE_AGAIN, updatedAt: new Date() })
      .where(eq(billingAccounts.orgId, ctx.orgId));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'billing.continued_free',
      targetType: 'billing',
      targetId: ctx.orgId,
    });
    await notifyOwners(tx, ctx.orgId, 'billing.continued_free', () => ({}));
  });
  return getBillingOverview(ctx);
}

/** Free after a paid contract: no end date and no planned deletion */
const FREE_AGAIN = {
  plan: 'free',
  billingInterval: null,
  endedAt: null,
  purgeAfter: null,
  freeAfterEnd: false,
} as const satisfies Partial<typeof billingAccounts.$inferInsert>;

/** 支払い方法の変更・請求書の確認（決済サービスの管理画面） */
export async function createPortalSession(ctx: BillingContext) {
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
  const config = getConfig();
  try {
    const s = await stripeClient(config).createPortalSession({
      customer: account.stripeCustomerId,
      // The screen reads the contract again when the customer comes back (refreshBilling)
      returnUrl: `${billingPageUrl(org.slug)}?portal=return`,
      locale: ctx.locale ?? 'ja',
      configuration: config.STRIPE_PORTAL_CONFIGURATION,
    });
    return { url: s.url };
  } catch (err) {
    throw stripeFailure(err);
  }
}

/** Back from the portal: take over what changed there, and pay with a new card, without waiting for the notification */
export async function refreshBilling(ctx: OrgContext) {
  requirePermission(ctx, 'billing.manage');
  try {
    await syncCustomer(ctx.db, { orgId: ctx.orgId }, 'portal_return', IN_REQUEST);
  } catch (err) {
    throw stripeFailure(err);
  }
  return getBillingOverview(ctx);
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
  /** Subscriptions that go on charging a customer who has a manual contract */
  nextToManual: string[];
}
const UNCHANGED = {
  changed: [],
  from: null,
  to: null,
  duplicatesCanceled: [],
  nextToManual: [],
} satisfies Omit<SyncResult, 'orgId'>;

/** 顧客ID・契約ID・組織ID のどれか */
interface CustomerRef {
  orgId?: string;
  customerId?: string | null;
  subscriptionId?: string | null;
}

async function resolveOrgId(
  db: Database,
  ref: CustomerRef,
): Promise<{ orgId: string; customerId: string | null } | null> {
  const known = await withSystem(db, async (tx) => {
    const conds = [];
    if (ref.orgId) conds.push(eq(billingAccounts.orgId, ref.orgId));
    if (ref.customerId) conds.push(eq(billingAccounts.stripeCustomerId, ref.customerId));
    if (ref.subscriptionId)
      conds.push(eq(billingAccounts.stripeSubscriptionId, ref.subscriptionId));
    for (const c of conds) {
      const [a] = await tx.select().from(billingAccounts).where(c);
      if (a) return { orgId: a.orgId, customerId: a.stripeCustomerId ?? ref.customerId ?? null };
    }
    return null;
  });
  if (known || !ref.subscriptionId) return known;
  // 申込の直後で、まだ顧客IDを記録していない：決済サービスの記録（metadata.org_id）から探す
  const sub = await stripeClient().retrieveSubscription(ref.subscriptionId);
  const orgId = sub.metadata?.org_id;
  if (!orgId || !/^[0-9a-f-]{36}$/i.test(orgId)) return null;
  const [org] = await withSystem(db, (tx) =>
    tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, orgId)),
  );
  return org ? { orgId: org.id, customerId: sub.customer } : null;
}

/** 組織の契約を決済サービスの最新の状態に合わせる */
export async function syncCustomer(
  db: Database,
  ref: CustomerRef,
  reason: string,
  patience: Patience,
): Promise<SyncResult> {
  const found = await resolveOrgId(db, ref);
  if (!found) return { orgId: null, ...UNCHANGED };
  return withBillingLease(db, found.orgId, patience, (lease) =>
    syncAccount(lease, found.customerId, reason),
  );
}

/**
 * The same for an operation that has its turn already. The state is read during the turn, so with several notifications
 * at the same time, or an old one that comes late, the last one to write still writes the latest state.
 */
async function syncAccount(
  lease: BillingLease,
  foundCustomerId: string | null,
  reason: string,
): Promise<SyncResult> {
  const { orgId, account, stripe, write } = lease;
  const config = getConfig();
  const customerId = account.stripeCustomerId ?? foundCustomerId;
  if (!customerId) return { orgId, ...UNCHANGED };
  if (account.source === 'manual') return syncNextToManual(lease, customerId);

  let { primary, duplicates } = pickSubscription(
    account,
    await stripe.listSubscriptions(customerId),
  );
  let card = account.stripePaymentMethod;
  if (primary && LIVE_PAID.has(primary.status)) {
    const c = await alignCard(stripe, account, primary);
    let settled = true;
    if (c.replaced && (primary.status === 'past_due' || primary.status === 'unpaid')) {
      settled = await payNewestInvoice(stripe, orgId, primary);
      ({ primary, duplicates } = pickSubscription(
        account,
        await stripe.listSubscriptions(customerId),
      ));
    }
    if (settled) card = c.card;
  }
  const { invoices, refunded } = await readInvoices(stripe, orgId, customerId);
  // 二重の申込：後から来た有料の契約を取り消し、支払い済みの請求を返金する
  const undone: UndoneDuplicate[] = [];
  for (const dup of duplicates) undone.push(await undoDuplicate(stripe, orgId, dup, invoices));
  const duplicatesCanceled = undone.map((d) => d.subscription);

  const synced = await write(async (tx, before): Promise<SyncResult | null> => {
    // 請求書の写し（決済サービスの ID で1件にまとめる）
    for (const inv of invoices) await upsertInvoice(tx, orgId, inv, refunded.get(inv.id));
    for (const d of undone) await recordDuplicate(tx, orgId, d);
    // This turn took so long that an operator could agree on a contract meanwhile
    if (before.source === 'manual') return null;

    const now = new Date();
    // The owner chose Free for the time after the contract. Whether it fits counts when the contract ends
    const overFree =
      before.freeAfterEnd && primary?.status === 'canceled'
        ? overLimits('free', await usageCounts(tx, orgId))
        : null;
    const next = applySubscription(before, primary, customerId, config, now, {
      toFree: overFree?.length === 0,
    });
    next.stripePaymentMethod = card;
    // 決済画面での申込が終わったら、申込中の記録を消す
    if (primary && before.checkoutSessionId && LIVE_PAID.has(primary.status))
      Object.assign(next, NO_CHECKOUT);
    const fromE = entitlementsOf(before, config, now);
    const toE = entitlementsOf({ ...before, ...next } as BillingAccount, config, now);
    next.auditLogUntil = auditLogUntil(before, fromE, toE, now);
    const [after] = await tx
      .update(billingAccounts)
      .set({ ...next, syncedAt: now, updatedAt: now })
      .where(eq(billingAccounts.orgId, orgId))
      .returning();

    const changed = diffFields(before, after!);
    if (changed.length || undone.length) {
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
          interval: toE.interval,
          duplicatesCanceled,
        },
      });
    }
    await onTransition(tx, orgId, { before, after: after!, fromE, toE, overFree }, config);
    return {
      orgId,
      changed,
      from: fromE.state,
      to: toE.state,
      duplicatesCanceled,
      nextToManual: [],
    };
  });
  return synced ?? { ...(await syncNextToManual(lease, customerId)), duplicatesCanceled };
}

/**
 * A manual contract stays as it was agreed, whatever Stripe says. Its invoices are still copied, because an earlier
 * payment may be refunded. A subscription that goes on would charge the customer twice, and only an operator knows
 * which of the two contracts is the right one. One that runs out was canceled to change to the manual contract.
 */
async function syncNextToManual(
  { db, orgId, stripe, write }: BillingLease,
  customerId: string,
): Promise<SyncResult> {
  const running = (await stripe.listSubscriptions(customerId)).filter(
    (s) => LIVE_PAID.has(s.status) && renews(s),
  );
  const { invoices, refunded } = await readInvoices(stripe, orgId, customerId);
  await write(async (tx) => {
    for (const inv of invoices) await upsertInvoice(tx, orgId, inv, refunded.get(inv.id));
    await tx
      .update(billingAccounts)
      .set({ syncedAt: new Date() })
      .where(eq(billingAccounts.orgId, orgId));
  });
  for (const { id } of running)
    await raiseOpsAlert(db, {
      kind: 'billing.double_contract',
      key: id,
      subject: '個別の契約の組織に、Stripeの契約が続いています',
      text: [
        '個別の契約（plan grant）の組織に、Stripeの有料の契約もあり、更新のたびに請求が起きます。',
        '個別の契約が正しければ、Stripeのダッシュボードでこの契約を解約し、重なった分を返金してください。',
        'Stripeの契約が正しければ、plan revokeを実行してください。個別の契約が終わり、Stripeの契約に切り替わります。',
        'Stripeに続いている契約がほかにもあるときは、残さない契約を先にダッシュボードですぐに解約してください（docs/OPERATIONS.md 13章）。',
        '',
        `組織ID：${orgId}`,
        `Stripeの契約ID：${id}`,
      ].join('\n'),
      details: { orgId, subscription: id },
    });
  return { orgId, ...UNCHANGED, nextToManual: running.map((s) => s.id) };
}

/** Whether it charges again after the current period. In the Dashboard an end can also be set for a later day */
function renews(sub: StripeSubscription): boolean {
  const end = subscriptionEndsAt(sub);
  const period = subscriptionPeriod(sub);
  return !end || (period.end !== null && end > period.end);
}

/** 主の契約：記録済みの有料の契約 → 最も古い有料の契約 → 最新の契約（解約済み・未完了を含む） */
function pickSubscription(before: BillingAccount, subs: StripeSubscription[]) {
  const paid = subs.filter((s) => LIVE_PAID.has(s.status)).sort((a, b) => a.created - b.created);
  const primary: StripeSubscription | null =
    paid.find((s) => s.id === before.stripeSubscriptionId) ??
    paid[0] ??
    [...subs].sort((a, b) => b.created - a.created)[0] ??
    null;
  return { primary, duplicates: paid.filter((s) => s.id !== primary?.id) };
}

/**
 * One card per customer (T-106). Stripe keeps a card in two places and charges the one on the subscription first.
 * Checkout stores the card there, but the customer portal changes only the default of the customer, so a card replaced
 * in the portal would never be charged. The place that changed since the last time has the latest choice, and the other
 * one gets its card. A subscription we have not seen before brings the card of its checkout.
 *
 * @returns the card in force, and whether it replaced another one
 */
async function alignCard(
  client: StripeClient,
  before: BillingAccount,
  sub: StripeSubscription,
): Promise<{ card: string | null; replaced: boolean }> {
  const customer = await client.retrieveCustomer(sub.customer);
  const onCustomer = customer.invoice_settings?.default_payment_method ?? null;
  const onSubscription = sub.default_payment_method ?? null;
  const known = before.stripePaymentMethod;
  const isNew = sub.id !== before.stripeSubscriptionId;
  const inPortal = !isNew && !!onCustomer && onCustomer !== known;
  const card = inPortal ? onCustomer : (onSubscription ?? onCustomer);
  if (!card) return { card, replaced: false };
  try {
    // Without a card of its own the subscription uses the one of the customer
    if (onSubscription && onSubscription !== card) await client.setSubscriptionCard(sub.id, card);
    if (onCustomer !== card) await client.setCustomerCard(customer.id, card);
  } catch (err) {
    if (!(err instanceof StripeApiError) || err.retryable) throw err;
    // For example a way to pay that the subscription does not accept. The contract itself is still brought up to date
    log.warn('billing.card_not_applied', {
      orgId: before.orgId,
      subscription: sub.id,
      code: err.code,
    });
    return { card: known, replaced: false };
  }
  return { card, replaced: !isNew && card !== (known ?? onSubscription) };
}

/**
 * Pay the newest invoice with the new card at once. Stripe itself waits for its next retry, and after the last one it
 * never tries again. The newest invoice decides whether the subscription is in order; what is open from earlier periods
 * is left to the operator (docs/OPERATIONS.md, chapter 13).
 *
 * A declined card is an answer too: the contract stays unpaid until the customer gives another card or pays the invoice.
 *
 * @returns false: no clear answer, so the next synchronization has to try again
 */
async function payNewestInvoice(
  client: StripeClient,
  orgId: string,
  sub: StripeSubscription,
): Promise<boolean> {
  const newest = (await client.listInvoices(sub.customer)).find(
    (i) => invoiceSubscriptionId(i) === sub.id && i.status !== 'void',
  );
  if (newest?.status !== 'open' && newest?.status !== 'draft') return true;
  try {
    await client.payInvoice(newest);
    return true;
  } catch (err) {
    if (!(err instanceof StripeApiError)) throw err;
    log.info('billing.new_card_not_charged', { orgId, invoice: newest.id, code: err.code });
    return !err.retryable;
  }
}

type AccountPatch = Partial<typeof billingAccounts.$inferInsert>;

/** Entries written while the plan had the audit log stay readable without it. Called wherever the plan can change */
function auditLogUntil(
  before: BillingAccount,
  from: Entitlements,
  to: Entitlements,
  now: Date,
): Date | null {
  if (to.features.auditLog) return null;
  return from.features.auditLog ? now : before.auditLogUntil;
}

/**
 * The plan of a price that is not in the configuration: replaced since the contract began, or a special price made in
 * the Dashboard. The metadata counts last, because a change in the Dashboard leaves it as it was.
 */
function planOfUnlistedPrice(
  before: BillingAccount,
  sub: StripeSubscription,
  price: StripePrice,
): PaidPlanKey | null {
  // `billing setup` creates one product for each plan
  const product = PAID_PLAN_KEYS.find((plan) => STRIPE_PRODUCTS[plan].id === price.product);
  if (product) return product;
  if (price.id === before.stripePriceId && isPaidPlanKey(before.plan)) return before.plan;
  return isPaidPlanKey(sub.metadata?.plan) ? sub.metadata.plan : null;
}

/** The plan and the interval of a subscription. null: cannot be known from its price */
function soldAs(before: BillingAccount, sub: StripeSubscription, config: AppConfig) {
  const price = sub.items.data[0]?.price;
  const listed = planForPrice(price?.id, config);
  const every = price?.recurring?.interval;
  return {
    plan: listed?.plan ?? (price ? planOfUnlistedPrice(before, sub, price) : null),
    interval: listed?.interval ?? (isBillingInterval(every) ? every : null),
  };
}

/** The public sites stop, and what is in the organization is deleted after the retention period */
const endOfContract = (endedAt: Date, config: AppConfig) => ({
  endedAt,
  purgeAfter: new Date(endedAt.getTime() + config.BILLING_RETENTION_DAYS * 86_400_000),
});

/** What a scheduled change leads to, as we noted it when it was made. Its price may have been replaced since */
const plannedBy = ({ plan, interval }: Record<string, string | undefined>) =>
  isPaidPlanKey(plan) && isBillingInterval(interval) ? { plan, interval } : null;

function applySubscription(
  before: BillingAccount,
  sub: StripeSubscription | null,
  customerId: string,
  config: AppConfig,
  now: Date,
  /** toFree: the contract that ends here continues as Free */
  opts: { toFree: boolean },
): AccountPatch {
  const patch: AccountPatch = {
    stripeCustomerId: customerId,
    scheduledPlan: null,
    scheduledInterval: null,
    scheduledAt: null,
    stripeScheduleId: null,
  };
  if (!sub) {
    return {
      ...patch,
      subscriptionStatus: null,
      stripeSubscriptionId: null,
      billingInterval: null,
    };
  }
  const priceId = sub.items.data[0]?.price.id ?? null;
  const period = subscriptionPeriod(sub);
  const endsAt = subscriptionEndsAt(sub);
  const { plan, interval } = soldAs(before, sub, config);
  if (!plan && priceId)
    log.warn('billing.unknown_price', { orgId: before.orgId, priceId, subscription: sub.id });
  const wasPaid = before.plan !== 'free' || LIVE_PAID.has(before.subscriptionStatus ?? '');
  Object.assign(patch, {
    stripeSubscriptionId: sub.id,
    stripePriceId: priceId,
    subscriptionStatus: sub.status,
    billingInterval: null,
    currentPeriodStart: period.start,
    currentPeriodEnd: endsAt ?? period.end,
    cancelAtPeriodEnd: endsAt !== null,
  } satisfies AccountPatch);
  if (LIVE_PAID.has(sub.status)) {
    patch.plan = plan ?? before.plan;
    patch.billingInterval = interval ?? before.billingInterval;
    // 再開：終了の記録と削除の予定を取り消す
    patch.endedAt = null;
    patch.purgeAfter = null;
    if (!endsAt) patch.freeAfterEnd = false;
    patch.stripeScheduleId = subscriptionScheduleId(sub);
    const next = scheduledPrice(sub);
    const to = next && (planForPrice(next.price, config) ?? plannedBy(next.metadata));
    if (to) {
      patch.scheduledPlan = to.plan;
      patch.scheduledInterval = to.interval;
      patch.scheduledAt = next.at;
    }
  }
  if (sub.status === 'past_due' || sub.status === 'unpaid') {
    patch.pastDueSince = before.pastDueSince ?? now;
  } else {
    patch.pastDueSince = null;
  }
  if (sub.status === 'canceled' || sub.status === 'incomplete_expired') {
    if (wasPaid && sub.status === 'canceled') {
      if (opts.toFree) {
        Object.assign(patch, FREE_AGAIN);
      } else {
        const end = endOfContract(sub.ended_at ? new Date(sub.ended_at * 1000) : now, config);
        patch.endedAt = before.endedAt ?? end.endedAt;
        patch.purgeAfter = before.purgeAfter ?? end.purgeAfter;
        patch.freeAfterEnd = false;
      }
    }
    patch.cancelAtPeriodEnd = false;
  }
  return patch;
}

const DIFF_KEYS = [
  'plan',
  'billingInterval',
  'subscriptionStatus',
  'stripeSubscriptionId',
  'stripePriceId',
  'stripePaymentMethod',
  'cancelAtPeriodEnd',
  'currentPeriodEnd',
  'scheduledPlan',
  'scheduledInterval',
  'scheduledAt',
  'stripeScheduleId',
  'pastDueSince',
  'endedAt',
  'purgeAfter',
] as const;

function diffFields(a: BillingAccount, b: BillingAccount): string[] {
  const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : (v ?? null));
  return DIFF_KEYS.filter((k) => norm(a[k]) !== norm(b[k]));
}

/**
 * The newest invoices, and what was refunded of them. An amount that cannot be known is missing, and what we wrote down
 * before stays. If Stripe refuses to show payments, for example to a key without the right, the contract still has to
 * be brought up to date. A failure that may pass is thrown, so that the job tries again.
 */
async function readInvoices(client: StripeClient, orgId: string, customerId: string) {
  const unlessRefused = (err: unknown) => {
    if (!(err instanceof StripeApiError) || err.retryable) throw err;
    log.warn('billing.refunds_unknown', { orgId, status: err.status, code: err.code });
  };
  const invoices = await client.listInvoices(customerId, { payments: true }).catch((err) => {
    unlessRefused(err);
    return client.listInvoices(customerId);
  });
  let refunded = new Map<string, number>();
  if (invoices.some((i) => i.amount_paid > 0 && i.payments))
    try {
      refunded = await client.refundedAmounts(customerId, invoices);
    } catch (err) {
      unlessRefused(err);
    }
  return { invoices, refunded };
}

/** @param refunded undefined: not known */
async function upsertInvoice(
  tx: Tx,
  orgId: string,
  inv: StripeInvoice,
  refunded: number | undefined,
) {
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
    refundedAmount: refunded,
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

interface UndoneDuplicate {
  subscription: string;
  refunds: { invoiceId: string; amount: number }[];
  refunded: number;
}

/**
 * Undo a second subscription of the same customer. The refund comes first: it can be repeated safely, and as long as
 * the subscription lives, a failed attempt is found and repeated. After a cancellation it would no longer be found.
 */
async function undoDuplicate(
  client: StripeClient,
  orgId: string,
  dup: StripeSubscription,
  invoices: StripeInvoice[],
): Promise<UndoneDuplicate> {
  const refunds = [];
  let refunded = 0;
  for (const inv of invoices) {
    if (invoiceSubscriptionId(inv) !== dup.id || inv.amount_paid <= 0) continue;
    const { amount } = await client.refundInvoice(inv, `dup-refund:${inv.id}`);
    refunds.push({ invoiceId: inv.id, amount });
    refunded += amount;
  }
  await client.cancelSubscriptionNow(dup.id).catch((err) => {
    // すでに取り消し済み
    if (err instanceof StripeApiError && err.status === 404) return null;
    throw err;
  });
  log.warn('billing.duplicate_subscription_canceled', { orgId, subscription: dup.id, refunded });
  return { subscription: dup.id, refunds, refunded };
}

/** Our record of it, and the messages to everybody concerned */
async function recordDuplicate(
  tx: Tx,
  orgId: string,
  { subscription, refunds, refunded }: UndoneDuplicate,
) {
  for (const { invoiceId, amount } of refunds)
    await tx
      .update(billingInvoices)
      .set({ refundedAmount: amount, updatedAt: new Date() })
      .where(eq(billingInvoices.stripeInvoiceId, invoiceId));
  await recordAudit(tx, {
    orgId,
    actorUserId: null,
    action: 'billing.duplicate_canceled',
    targetType: 'billing',
    targetId: orgId,
    data: { subscription, refunded },
  });
  await notifyOwners(tx, orgId, 'billing.duplicate_canceled', () => ({ refunded }));
  await notifyOperators(
    tx,
    'billing.duplicate_canceled',
    '重複した申込を取り消しました',
    `組織${orgId}の重複した契約${subscription}を取り消し、${yen(refunded)}を返金しました。運営の画面で確認してください。`,
  );
}

export const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`;

interface Transition {
  before: BillingAccount;
  after: BillingAccount;
  fromE: Entitlements;
  toE: Entitlements;
  /** What kept the organization from continuing on Free, if the owner had chosen that */
  overFree: OverLimit[] | null;
}

/** 状態の変化を知らせ、必要な後処理（猶予の確認・データの削除）の予定を積む */
async function onTransition(
  tx: Tx,
  orgId: string,
  { before, after, fromE, toE, overFree }: Transition,
  config: AppConfig,
) {
  const from = fromE.state;
  const to = toE.state;
  const wasPaid = PAID_STATES.includes(from);
  const isPaid = PAID_STATES.includes(to);
  const wasUnpaid = from === 'past_due' || from === 'restricted';
  const isUnpaid = to === 'past_due' || to === 'restricted';
  // Not by the state: the owner can cancel while a payment is open, and Stripe keeps the end when it is paid later
  const wasEnding = isEnding(before, fromE);
  const ending = isEnding(after, toE);

  if (to === 'active' && !wasPaid) {
    await notifyOwners(tx, orgId, 'billing.subscribed', (t) => ({
      plan: planLabel(t, toE.plan, toE.interval),
      restarted: from === 'ended',
      renewsAt: toE.periodEnd,
    }));
    return;
  }
  const planChanged =
    wasPaid && isPaid && (fromE.plan !== toE.plan || fromE.interval !== toE.interval);
  if (planChanged) {
    const planned = before.scheduledPlan === toE.plan && before.scheduledInterval === toE.interval;
    await notifyOwners(tx, orgId, 'billing.plan_changed', (t) => ({
      from: planLabel(t, fromE.plan, fromE.interval),
      to: planLabel(t, toE.plan, toE.interval),
      prorated: !planned,
    }));
  } else if (isPaid && wasPaid && !ending) {
    // A change that waits for the end of the period was scheduled, replaced or withdrawn
    const { scheduledPlan: plan, scheduledInterval: interval } = after;
    if (plan && (plan !== before.scheduledPlan || interval !== before.scheduledInterval))
      await notifyOwners(tx, orgId, 'billing.plan_change_scheduled', (t) => ({
        from: planLabel(t, toE.plan, toE.interval),
        to: planLabel(t, plan, interval),
        at: after.scheduledAt,
      }));
    else if (!plan && before.scheduledPlan)
      await notifyOwners(tx, orgId, 'billing.plan_change_withdrawn', (t) => ({
        plan: planLabel(t, toE.plan, toE.interval),
      }));
  }
  if (ending && !wasEnding) {
    await notifyOwners(tx, orgId, 'billing.cancel_scheduled', () => ({
      endsAt: toE.periodEnd,
      unpaid: isUnpaid,
      days: config.BILLING_RETENTION_DAYS,
      free: after.freeAfterEnd,
    }));
  }
  if (isPaid && wasEnding && !ending) {
    await notifyOwners(tx, orgId, 'billing.cancel_withdrawn', () => ({}));
  }
  if (to === 'past_due' && from !== 'past_due' && after.pastDueSince) {
    await notifyOwners(tx, orgId, 'billing.payment_failed', () => ({ until: toE.graceUntil }));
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
  if (wasUnpaid && isPaid && !isUnpaid) {
    await notifyOwners(tx, orgId, 'billing.payment_recovered', () => ({
      restarted: from === 'restricted',
      endsAt: ending && wasEnding ? toE.periodEnd : null,
    }));
  }
  if (to === 'free' && wasPaid) {
    await notifyOwners(tx, orgId, 'billing.continued_free', () => ({}));
  }
  if (to === 'ended' && from !== 'ended' && after.endedAt && after.purgeAfter) {
    const canSubscribe = canSubscribeAgain(await usageCounts(tx, orgId));
    await notifyOwners(tx, orgId, 'billing.contract_ended', (t, locale) => ({
      purgeAfter: after.purgeAfter,
      inquiry: canSubscribe ? null : inquiryUrl(locale),
      over: overFree?.length ? overLimitText(t, locale, overFree) : null,
    }));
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
    // About an hour: a payment page may have to be closed at Stripe first
    maxAttempts: 20,
    timeoutMs: 10 * 60_000,
  });
}

// ---------------------------------------------------------------------------
// 通知
// ---------------------------------------------------------------------------

/** Mail to every owner, in the language of each. `facts` gets the translator for names that differ by language */
export async function notifyOwners<K extends BillingMailKind>(
  tx: Tx,
  orgId: string,
  kind: K,
  facts: (t: Translate, locale: UiLocale) => BillingMailFacts<K>,
) {
  const org = await orgAndSlug(tx, orgId);
  const owners = await tx
    .select({
      email: users.email,
      name: users.displayName,
      uiLocale: users.uiLocale,
      disabledAt: users.disabledAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), eq(memberships.role, 'owner')));
  for (const r of owners) {
    const stopped = !!r.disabledAt;
    if (stopped && !EVEN_IF_STOPPED.has(kind)) continue;
    const locale = isUiLocale(r.uiLocale) ? r.uiLocale : 'ja';
    const url = stopped ? appUrl(inLanguage(locale, '/legal')) : billingPageUrl(org.slug);
    const mail = billingMail(
      kind,
      locale,
      { name: r.name, org: org.name, url, stopped },
      facts(translatorFor(locale), locale),
    );
    await queueEmail(tx, { to: r.email, ...mail, kind });
  }
}

/** @returns how many operators there are to read it */
export async function notifyOperators(tx: Tx, kind: string, subject: string, text: string) {
  const ops = await tx
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.platformRole, 'operator'), isNull(users.disabledAt)));
  for (const o of ops) {
    await queueEmail(tx, { to: o.email, subject: `［運営］${subject}`, text, kind });
  }
  return ops.length;
}

// ---------------------------------------------------------------------------
// Webhook の受け取りと処理
// ---------------------------------------------------------------------------

export const BILLING_EVENT_JOB = 'billing.event';
export const BILLING_NOTICE_JOB = 'billing.notice';
export const BILLING_PURGE_JOB = 'billing.purge';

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
  const handled = isHandledStripeEvent(ev.type);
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
        // Waiting for its turn and for slow answers of Stripe
        timeoutMs: 180_000,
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
    // The ID of a schedule starts with `sub_sched_`
    const subscriptionId = /^sub_(?!sched_)/.test(ev.objectId ?? '') ? ev.objectId : null;
    try {
      const ref = { customerId: ev.customerId, subscriptionId };
      const r = await syncCustomer(db, ref, ev.type, IN_JOB);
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
          `AIの月間原価が全体の上限に達しました（${String(job.payload.month)}）`,
          [
            `今月の全組織のAI原価が${yen(Number(job.payload.usedYen ?? 0))}となり、上限${yen(Number(job.payload.limitYen ?? 0))}に達したため、新しいAI依頼を止めています。`,
            '組織ごとの利用量を運営の画面で確認し、不正な利用・設定の誤りがないか調べてください。',
            '上限を変えるときはAI_PLATFORM_MONTHLY_BUDGET_YENを秘密管理で更新して再起動します（docs/OPERATIONS.md）。',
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
        await notifyOwners(tx, orgId, 'billing.restricted', () => ({}));
        return { notified: 'restricted' };
      }
      if (kind === 'purge_reminder') {
        if (e.state !== 'ended' || e.purged || !e.purgeAfter) return { skipped: e.state };
        // Left over from an earlier end of a contract: "in 7 days" would not be true
        if (e.purgeAfter.getTime() - Date.now() > 8 * 86_400_000) return { skipped: 'not_yet' };
        const canSubscribe = canSubscribeAgain(await usageCounts(tx, orgId));
        await notifyOwners(tx, orgId, 'billing.purge_reminder', (_, locale) => ({
          purgeAfter: e.purgeAfter,
          inquiry: canSubscribe ? null : inquiryUrl(locale),
        }));
        return { notified: 'purge_reminder' };
      }
      return { skipped: 'unknown_kind' };
    });
  },
};

// ---------------------------------------------------------------------------
// 運営者の操作（手動の契約・照合）
// ---------------------------------------------------------------------------

/**
 * 請求書払いなどの個別の契約を設定する（運営者のコマンドから）.
 *
 * Somebody could still pay on a payment page that the owner has opened and left, and would then have two contracts. So
 * the page is closed first. A payment that came before is taken over, and speaks against the manual contract below.
 */
export async function grantManualPlan(
  db: Database,
  orgId: string,
  plan: PlanKey,
  note: string | null,
): Promise<{ changed: boolean }> {
  await closeCheckout(db, orgId, IN_JOB);
  return withSystem(db, async (tx) => {
    const a = await lockAccount(tx, orgId);
    // Opened again meanwhile, or somebody is changing the contract at Stripe at this moment
    if (await checkoutIsOpen(tx, [orgId])) throw refusal(409, 'billing_busy');
    // A contract would not open it again
    if (a.purgedAt) throw dataDeleted();
    const config = getConfig();
    const e = entitlementsOf(a, config);
    // A subscription that is set to end may run out next to the manual contract: it charges nothing more
    if (a.source === 'stripe' && ['active', 'past_due', 'restricted'].includes(e.state))
      throw conflict(
        'stripe_subscription_active',
        e.state === 'active'
          ? '決済サービスの有料の契約が続いています。所有者が期間の終わりの解約を予約すると、その日を待たずに設定できます'
          : '決済サービスの契約に、支払いの終わっていない請求があります。支払いが済むか契約が終わってから設定してください',
      );
    if (a.source === 'manual' && a.plan === plan && (a.manualNote ?? null) === note)
      return { changed: false };
    await setManual(tx, a, config, {
      source: 'manual',
      plan,
      manualNote: note,
      // Agreed limits belong to an Enterprise contract
      limitOverrides: plan === 'enterprise' ? a.limitOverrides : null,
    });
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

/**
 * Start or end a manual contract. Nothing of an earlier subscription stays, or the end of that subscription would one
 * day count as the end of the manual contract. Only what the owner chose for the time after the subscription
 * (`freeAfterEnd`) is kept, because it cannot be read from Stripe: a contract that was granted by mistake leads back.
 */
async function setManual(
  tx: Tx,
  before: BillingAccount,
  config: AppConfig,
  values: Pick<BillingAccount, 'source' | 'plan' | 'manualNote' | 'limitOverrides'>,
): Promise<BillingAccount> {
  const now = new Date();
  const next = {
    ...values,
    subscriptionStatus: null,
    stripeSubscriptionId: null,
    stripePriceId: null,
    billingInterval: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    scheduledPlan: null,
    scheduledInterval: null,
    scheduledAt: null,
    stripeScheduleId: null,
    endedAt: null,
    purgeAfter: null,
    pastDueSince: null,
  };
  const fromE = entitlementsOf(before, config, now);
  const toE = entitlementsOf({ ...before, ...next }, config, now);
  const [after] = await tx
    .update(billingAccounts)
    .set({ ...next, auditLogUntil: auditLogUntil(before, fromE, toE, now), updatedAt: now })
    .where(eq(billingAccounts.orgId, before.orgId))
    .returning();
  // The AI budget agreed with an Enterprise customer ends with that contract. Kept, it would exceed the revenue of
  // the plan that follows (T-98)
  if (isEnterpriseContract(before) && values.plan !== 'enterprise')
    await setAiBudget(tx, before.orgId, null);
  return after!;
}

const isEnterpriseContract = (a: BillingAccount) =>
  a.source === 'manual' && a.plan === 'enterprise';

const setAiBudget = (tx: Tx, orgId: string, yen: number | null) =>
  tx
    .update(organizations)
    .set({ aiMonthlyBudgetYen: yen, updatedAt: new Date() })
    .where(eq(organizations.id, orgId));

/**
 * Limits agreed with an Enterprise customer. `values` changes the named ones, null goes back to the limits of the plan,
 * and `{}` changes nothing. @returns the limits in force
 */
export async function setPlanLimits(
  db: Database,
  orgId: string,
  values: (LimitOverrides & { aiMonthlyBudgetYen?: number }) | null,
): Promise<PlanLimits> {
  return withSystem(db, async (tx) => {
    const a = await lockAccount(tx, orgId);
    if (!isEnterpriseContract(a))
      throw conflict(
        'not_enterprise',
        '上限を個別に決められるのは、Enterpriseの個別の契約の組織だけです。先にplan grantで設定してください',
      );
    if (!values || Object.keys(values).length) {
      const { aiMonthlyBudgetYen, ...limits } = values ?? {};
      const limitOverrides = values && parseLimitOverrides({ ...a.limitOverrides, ...limits });
      await tx
        .update(billingAccounts)
        .set({ limitOverrides, updatedAt: new Date() })
        .where(eq(billingAccounts.orgId, orgId));
      if (!values || aiMonthlyBudgetYen !== undefined)
        await setAiBudget(tx, orgId, aiMonthlyBudgetYen ?? null);
      await recordAudit(tx, {
        orgId,
        actorUserId: null,
        action: 'billing.limits_set',
        targetType: 'billing',
        targetId: orgId,
        data: { limits: values, via: 'admin-cli' },
      });
    }
    return (await loadEntitlements(tx, orgId)).limits;
  });
}

/**
 * Which of several subscriptions stays is for the operator to say. The rule for a second checkout, to undo the newer
 * one, would here refund the right contract as easily as the wrong one.
 */
function severalSubscriptions(
  before: BillingAccount,
  running: StripeSubscription[],
  config: AppConfig,
): AppError {
  const t = translatorFor('ja');
  const lines = running.map((sub) => {
    const { plan, interval } = soldAs(before, sub, config);
    const endsAt = subscriptionEndsAt(sub);
    const next = endsAt ?? subscriptionPeriod(sub).end;
    const day = next && formatDateTime(next, 'ja', { style: 'long', dateOnly: true });
    return `  ${sub.id}：${plan ? planLabel(t, plan, interval) : 'プラン不明'}。${day ?? '日付不明'}に${endsAt ? '終了' : '更新'}`;
  });
  return conflict(
    'several_subscriptions',
    [
      `決済サービスに、続いている契約が${running.length}件あります。残す契約を決めてください`,
      ...lines,
      '残さない契約をStripeのダッシュボードですぐに解約してから、もう一度plan revokeを実行してください（docs/OPERATIONS.md 13章）',
    ].join('\n'),
  );
}

/**
 * 個別の契約をやめる. With a subscription that runs at Stripe, the organization goes back to it. Without one the
 * contract ends now and the whole retention period begins, whenever an earlier subscription ended. A manual contract
 * for Free leaves nothing to end.
 */
export async function revokeManualPlan(
  db: Database,
  orgId: string,
): Promise<{
  changed: boolean;
  state: ContractState;
  purgeAfter: Date | null;
  /** The usage does not keep the owner from subscribing again */
  canSubscribe: boolean;
}> {
  const config = getConfig();
  const revoke = async (tx: Tx, a: BillingAccount, subs: StripeSubscription[]) => {
    const { state, purgeAfter } = entitlementsOf(a, config);
    const canSubscribe = canSubscribeAgain(await usageCounts(tx, orgId));
    if (a.source !== 'manual') return { changed: false, state, purgeAfter, canSubscribe };
    const now = new Date();
    const before = await setManual(tx, a, config, {
      source: 'stripe',
      plan: 'free',
      manualNote: null,
      limitOverrides: null,
    });
    const { primary } = pickSubscription(before, subs);
    const next: AccountPatch = primary
      ? applySubscription(before, primary, primary.customer, config, now, { toFree: false })
      : {};
    if (billingManaged(config) && a.plan !== 'free' && !LIVE_PAID.has(primary?.status ?? ''))
      Object.assign(next, endOfContract(now, config), { freeAfterEnd: false });
    const fromE = entitlementsOf(before, config, now);
    const toE = entitlementsOf({ ...before, ...next } as BillingAccount, config, now);
    const [after] = await tx
      .update(billingAccounts)
      .set({ ...next, auditLogUntil: auditLogUntil(before, fromE, toE, now), updatedAt: now })
      .where(eq(billingAccounts.orgId, orgId))
      .returning();
    await recordAudit(tx, {
      orgId,
      actorUserId: null,
      action: 'billing.manual_plan_revoked',
      targetType: 'billing',
      targetId: orgId,
      data: { via: 'admin-cli', to: toE.state },
    });
    await onTransition(tx, orgId, { before, after: after!, fromE, toE, overFree: null }, config);
    return { changed: true, state: toE.state, purgeAfter: toE.purgeAfter, canSubscribe };
  };
  if (!billingManaged(config))
    return withSystem(db, async (tx) => revoke(tx, await lockAccount(tx, orgId), []));
  try {
    const done = await withBillingLease(db, orgId, IN_JOB, async ({ account, stripe, write }) => {
      const customer = account.source === 'manual' ? account.stripeCustomerId : null;
      const subs = customer ? await stripe.listSubscriptions(customer) : [];
      const running = subs.filter((s) => LIVE_PAID.has(s.status));
      if (running.length > 1) throw severalSubscriptions(account, running, config);
      return write((tx, a) => revoke(tx, a, subs));
    });
    // Back at Stripe: its card counts again, and so does the rule of one subscription. If this fails, the next
    // comparison does it
    if (done.changed && PAID_STATES.includes(done.state))
      await syncCustomer(db, { orgId }, 'manual_revoked', IN_JOB).catch(() => null);
    return done;
  } catch (err) {
    throw stripeFailure(err);
  }
}

/**
 * 照合：決済サービスの顧客を持つすべての組織の状態を取り直し、記録との差を報告する。
 * 差は取り直した値で直す（Webhook の取りこぼしの回復）。
 */
export async function reconcileBilling(
  db: Database,
  opts: { orgId?: string; patience?: Patience } = {},
): Promise<{
  checked: number;
  mismatched: SyncResult[];
  /** Manual contracts next to which a subscription goes on. The operators have been told */
  double: { orgId: string; subscriptions: string[] }[];
  failed: { orgId: string; error: string }[];
}> {
  if (!billingManaged()) return { checked: 0, mismatched: [], double: [], failed: [] };
  const accounts = await withSystem(db, (tx) =>
    tx
      .select({ orgId: billingAccounts.orgId })
      .from(billingAccounts)
      .where(
        and(
          isNotNull(billingAccounts.stripeCustomerId),
          isNull(billingAccounts.purgedAt),
          opts.orgId ? eq(billingAccounts.orgId, opts.orgId) : undefined,
        ),
      ),
  );
  const mismatched: SyncResult[] = [];
  const double: { orgId: string; subscriptions: string[] }[] = [];
  const failed: { orgId: string; error: string }[] = [];
  for (const a of accounts) {
    try {
      const r = await syncCustomer(db, { orgId: a.orgId }, 'reconcile', opts.patience ?? IN_JOB);
      if (r.changed.length || r.duplicatesCanceled.length) mismatched.push(r);
      if (r.nextToManual.length) double.push({ orgId: a.orgId, subscriptions: r.nextToManual });
    } catch (err) {
      failed.push({ orgId: a.orgId, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { checked: accounts.length, mismatched, double, failed };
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
          `契約の照合で差がありました（${r.mismatched.length}件、失敗${r.failed.length}件）`,
          [
            `照合した組織：${r.checked}件。決済サービスの状態に合わせて直しました。`,
            ...r.mismatched.map(
              (m) => `差 ${m.orgId}：${m.changed.join(', ')}（${m.from} → ${m.to}）`,
            ),
            ...r.failed.map((f) => `失敗 ${f.orgId}：${f.error}`),
            '通知（Webhook）の取りこぼしが続く場合は、決済サービスのWebhookの配信状況を確認してください。',
          ].join('\n'),
        ),
      );
    }
    await withSystem(db, (tx) => scheduleDailyReconcile(tx, new Date(Date.now() + 60_000)));
    return { checked: r.checked, mismatched: r.mismatched.length, failed: r.failed.length };
  },
};
