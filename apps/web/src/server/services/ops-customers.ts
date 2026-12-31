/**
 * 運営者の顧客管理（M08）。組織ごとの契約の状態・決済サービスとの照合・利用量・問い合わせを1つの画面で確かめる。
 * 組織をまたいで読むため運営者だけが使える（requireOperator）。決済サービスの状態の取り直しは監査履歴に残す。
 */
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ROLE_LABELS } from '../authz';
import { billingManaged } from '../billing/connection';
import { computeEntitlements, loadEntitlements, STATE_LABELS } from '../billing/entitlements';
import { IN_REQUEST } from '../billing/lease';
import { PLANS } from '../billing/plans';
import { usageCounts } from '../billing/usage';
import { getConfig } from '../config';
import {
  aiRuns,
  billingAccounts,
  billingEvents,
  billingInvoices,
  memberships,
  organizations,
  supportTickets,
  users,
} from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { notFound } from '../errors';
import { recordAudit } from './audit';
import { reconcileBilling } from './billing';
import type { OperatorContext } from './extension-review';
import { findSite, sitesOf } from './suspension';

/** 副問い合わせの中で組織の ID を表名付きで参照する（同名の列と取り違えないため） */
const orgIdCol = sql.raw('"organizations"."id"');
const monthStart = sql`date_trunc('month', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo'`;

async function aiMonthYen(tx: Tx, orgId: string) {
  const [r] = await tx
    .select({ used: sql<string>`coalesce(sum(${aiRuns.costMicroYen}), 0)` })
    .from(aiRuns)
    .where(and(eq(aiRuns.orgId, orgId), sql`${aiRuns.createdAt} >= ${monthStart}`));
  return Number(r?.used ?? 0) / 1_000_000;
}

/** @param qRaw part of a name, the address of a page, or the mail address of a member */
export async function opsListCustomers(op: OperatorContext, qRaw: unknown) {
  // Addresses can be long. What identifies the site is at their beginning
  const q = z
    .string()
    .catch('')
    .parse(qRaw ?? '')
    .trim()
    .slice(0, 2000);
  return withSystem(op.db, async (tx) => {
    const reported = q ? await findSite(tx, q) : null;
    const orgs = await tx
      .select({
        id: organizations.id,
        name: organizations.name,
        slug: organizations.slug,
        createdAt: organizations.createdAt,
        aiBudgetOverrideYen: organizations.aiMonthlyBudgetYen,
        deletionScheduledFor: organizations.deletionScheduledFor,
        account: billingAccounts,
        members: sql<number>`(select count(*)::int from ${memberships} m where m.org_id = ${orgIdCol})`,
        openTickets: sql<number>`(select count(*)::int from ${supportTickets} t where t.org_id = ${orgIdCol} and t.status = 'open')`,
        failedEvents: sql<number>`(select count(*)::int from ${billingEvents} e where e.org_id = ${orgIdCol} and e.status = 'failed')`,
        aiMicroYen: sql<string>`(select coalesce(sum(r.cost_micro_yen), 0) from ${aiRuns} r where r.org_id = ${orgIdCol} and r.created_at >= ${monthStart})`,
      })
      .from(organizations)
      .leftJoin(billingAccounts, eq(billingAccounts.orgId, organizations.id))
      .where(
        q
          ? or(
              ilike(organizations.name, `%${q}%`),
              ilike(organizations.slug, `%${q}%`),
              reported ? eq(organizations.id, reported.orgId) : undefined,
              sql`exists (select 1 from ${memberships} m join ${users} u on u.id = m.user_id where m.org_id = ${orgIdCol} and u.email = ${q.toLowerCase()})`,
            )
          : undefined,
      )
      .orderBy(desc(organizations.createdAt))
      .limit(200);
    const config = getConfig();
    const customers = orgs.map((o) => {
      const a = o.account;
      // The same as loadEntitlements, which would need two more queries for each organization
      const e = computeEntitlements(a, {
        driver: config.BILLING_DRIVER,
        graceDays: config.BILLING_GRACE_DAYS,
        defaultAiBudgetYen: config.AI_MONTHLY_BUDGET_YEN,
        aiBudgetOverrideYen: o.aiBudgetOverrideYen,
        deletionScheduledFor: o.deletionScheduledFor,
      });
      return {
        id: o.id,
        name: o.name,
        slug: o.slug,
        createdAt: o.createdAt,
        state: e.state,
        stateLabel: STATE_LABELS[e.state],
        plan: e.plan,
        planName: PLANS[e.plan].name,
        source: e.source,
        subscriptionStatus: a?.subscriptionStatus ?? null,
        periodEnd: e.periodEnd,
        purgeAfter: e.purgeAfter,
        syncedAt: a?.syncedAt ?? null,
        /** The site with the address that was searched for */
        siteFound: reported?.orgId === o.id ? reported.name : null,
        members: o.members,
        openTickets: o.openTickets,
        failedEvents: o.failedEvents,
        aiYenThisMonth: Number(o.aiMicroYen) / 1_000_000,
        aiBudgetYen: e.limits.aiMonthlyBudgetYen,
      };
    });
    return { managed: billingManaged(), customers };
  });
}

export async function opsCustomerDetail(op: OperatorContext, orgId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw notFound('組織');
  return withSystem(op.db, async (tx) => {
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
    if (!org) throw notFound('組織');
    const e = await loadEntitlements(tx, orgId);
    const [a] = await tx.select().from(billingAccounts).where(eq(billingAccounts.orgId, orgId));
    const people = await tx
      .select({
        id: users.id,
        name: users.displayName,
        email: users.email,
        role: memberships.role,
        platformRole: users.platformRole,
        disabledAt: users.disabledAt,
        disabledReason: users.disabledReason,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.orgId, orgId))
      .orderBy(asc(memberships.createdAt), asc(users.email));
    const invoices = await tx
      .select()
      .from(billingInvoices)
      .where(eq(billingInvoices.orgId, orgId))
      .orderBy(desc(billingInvoices.issuedAt))
      .limit(12);
    const events = await tx
      .select({
        id: billingEvents.id,
        type: billingEvents.type,
        status: billingEvents.status,
        deliveries: billingEvents.deliveries,
        error: billingEvents.error,
        eventCreatedAt: billingEvents.eventCreatedAt,
        processedAt: billingEvents.processedAt,
      })
      .from(billingEvents)
      .where(eq(billingEvents.orgId, orgId))
      .orderBy(desc(billingEvents.createdAt))
      .limit(20);
    const tickets = await tx
      .select({
        id: supportTickets.id,
        subject: supportTickets.subject,
        status: supportTickets.status,
        lastMessageAt: supportTickets.lastMessageAt,
      })
      .from(supportTickets)
      .where(eq(supportTickets.orgId, orgId))
      .orderBy(desc(supportTickets.lastMessageAt))
      .limit(20);
    return {
      org: { id: org.id, name: org.name, slug: org.slug, createdAt: org.createdAt },
      owners: people.filter((p) => p.role === 'owner').map(({ name, email }) => ({ name, email })),
      sites: await sitesOf(tx, orgId),
      members: people.map(
        ({ id, name, email, role, platformRole, disabledAt, disabledReason }) => ({
          id,
          name,
          email,
          role: ROLE_LABELS[role],
          /** Their account can only be stopped after this role has been taken away */
          operator: platformRole === 'operator',
          stopped: disabledAt && { at: disabledAt, reason: disabledReason },
        }),
      ),
      entitlements: { ...e, stateLabel: STATE_LABELS[e.state], planName: PLANS[e.plan].name },
      account: a
        ? {
            source: a.source,
            plan: a.plan,
            subscriptionStatus: a.subscriptionStatus,
            stripeCustomerId: a.stripeCustomerId,
            stripeSubscriptionId: a.stripeSubscriptionId,
            cancelAtPeriodEnd: a.cancelAtPeriodEnd,
            pastDueSince: a.pastDueSince,
            endedAt: a.endedAt,
            purgeAfter: a.purgeAfter,
            purgedAt: a.purgedAt,
            manualNote: a.manualNote,
            syncedAt: a.syncedAt,
          }
        : null,
      usage: { ...(await usageCounts(tx, orgId)), aiYenThisMonth: await aiMonthYen(tx, orgId) },
      invoices: invoices.map((i) => ({
        id: i.id,
        number: i.number,
        status: i.status,
        total: i.total,
        amountPaid: i.amountPaid,
        refundedAmount: i.refundedAmount,
        currency: i.currency,
        billingReason: i.billingReason,
        issuedAt: i.issuedAt,
      })),
      events,
      tickets,
    };
  });
}

/** 運営者が決済サービスの状態を取り直す（照合の結果を返し、操作を監査履歴に残す） */
export async function opsReconcile(op: OperatorContext, orgId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw notFound('組織');
  const r = await reconcileBilling(op.db, { orgId, patience: IN_REQUEST });
  await withSystem(op.db, (tx) =>
    recordAudit(tx, {
      orgId,
      actorUserId: op.user.id,
      action: 'billing.operator_reconciled',
      targetType: 'billing',
      targetId: orgId,
      data: {
        checked: r.checked,
        changed: r.mismatched[0]?.changed ?? [],
        failed: r.failed.length,
      },
    }),
  );
  return r;
}
