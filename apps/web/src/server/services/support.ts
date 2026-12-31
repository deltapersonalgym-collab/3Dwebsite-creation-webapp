/**
 * 問い合わせ対応（M08）。組織のメンバーが運営者に問い合わせ、運営者が運営の画面から返信する。
 *
 * - 問い合わせは作成者と、組織の所有者・管理者だけが見られる（請求などの内容をほかのメンバーに見せない）。
 * - 運営者への知らせのメールには本文を載せない（件名と組織だけ。内容は運営の画面で読む）。
 * - 画面からの再送は requestId で1件にまとめる。
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { can } from '../authz';
import { getConfig } from '../config';
import {
  memberships,
  organizations,
  supportMessages,
  supportTickets,
  users,
  type SupportTicket,
} from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { conflict, notFound } from '../errors';
import { rule } from '../i18n-errors';
import { queueEmail } from '../mail';
import { memberMail } from '../mail/members';
import { recordAudit } from './audit';
import { notifyOperators } from './billing';
import { inOrg, requirePermission, type OrgContext } from './context';
import type { OperatorContext } from './extension-review';

export const SUPPORT_CATEGORIES = {
  billing: '契約・請求',
  technical: '使い方・不具合',
  account: 'アカウント・データ',
  other: 'その他',
} as const;

const RequestId = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/, '操作の識別子が不正です');
const Body = z.string().trim().min(1, rule('message_missing')).max(10_000, rule('message_long'));

const CreateInput = z.object({
  category: z.enum(['billing', 'technical', 'account', 'other']),
  subject: z.string().trim().min(1, rule('subject_missing')).max(120, rule('subject_long')),
  body: Body,
  requestId: RequestId,
});
const ReplyInput = z.object({ body: Body, requestId: RequestId });

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const opsLink = (id: string) =>
  `${getConfig().APP_BASE_URL.replace(/\/$/, '')}/ops/support?ticket=${id}`;

function ticketView(t: SupportTicket, extra: { createdByName?: string | null } = {}) {
  return {
    id: t.id,
    category: t.category,
    categoryLabel: SUPPORT_CATEGORIES[t.category],
    subject: t.subject,
    status: t.status,
    createdAt: t.createdAt,
    lastMessageAt: t.lastMessageAt,
    closedAt: t.closedAt,
    createdByName: extra.createdByName ?? null,
  };
}

/** 組織の所有者・管理者はすべて、それ以外は自分が作った問い合わせだけ */
function visibleTo(ctx: OrgContext) {
  return can(ctx.role, 'org.manage')
    ? eq(supportTickets.orgId, ctx.orgId)
    : and(eq(supportTickets.orgId, ctx.orgId), eq(supportTickets.createdBy, ctx.userId));
}

async function loadTicket(tx: Tx, ctx: OrgContext, ticketId: string) {
  if (!isUuid(ticketId)) throw notFound('問い合わせ');
  const [t] = await tx
    .select()
    .from(supportTickets)
    .where(and(eq(supportTickets.id, ticketId), visibleTo(ctx)));
  if (!t) throw notFound('問い合わせ');
  return t;
}

async function messagesOf(tx: Tx, ticketId: string) {
  const rows = await tx
    .select({
      id: supportMessages.id,
      authorKind: supportMessages.authorKind,
      body: supportMessages.body,
      createdAt: supportMessages.createdAt,
      authorName: users.displayName,
    })
    .from(supportMessages)
    .leftJoin(users, eq(users.id, supportMessages.authorUserId))
    .where(eq(supportMessages.ticketId, ticketId))
    .orderBy(supportMessages.createdAt);
  // 運営者の個人名は出さない（「運営チーム」として表示）
  return rows.map((m) => ({
    ...m,
    authorName: m.authorKind === 'operator' ? '運営チーム' : (m.authorName ?? '（退会した利用者）'),
  }));
}

export async function createTicket(ctx: OrgContext, raw: unknown) {
  requirePermission(ctx, 'org.view');
  const input = CreateInput.parse(raw);
  const r = await inOrg(ctx, async (tx) => {
    const [ticket] = await tx
      .insert(supportTickets)
      .values({
        orgId: ctx.orgId,
        createdBy: ctx.userId,
        category: input.category,
        subject: input.subject,
        requestId: input.requestId,
      })
      .onConflictDoNothing({ target: [supportTickets.orgId, supportTickets.requestId] })
      .returning();
    if (!ticket) {
      // 同じ requestId の再送は、見てよい問い合わせ（自分の問い合わせ・管理者）だけを返す
      const [same] = await tx
        .select()
        .from(supportTickets)
        .where(and(eq(supportTickets.requestId, input.requestId), visibleTo(ctx)));
      if (!same) throw conflict('request_id_conflict', 'このrequestIdは使われています');
      return { ticket: same, created: false };
    }
    await tx.insert(supportMessages).values({
      ticketId: ticket.id,
      orgId: ctx.orgId,
      authorUserId: ctx.userId,
      authorKind: 'customer',
      body: input.body,
      requestId: input.requestId,
    });
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'support.created',
      targetType: 'support_ticket',
      targetId: ticket.id,
      data: { category: input.category },
    });
    return { ticket, created: true };
  });
  if (r.created) {
    await withSystem(ctx.db, async (tx) => {
      const [org] = await tx
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, ctx.orgId));
      await notifyOperators(
        tx,
        'support.created',
        `新しい問い合わせ：${r.ticket.subject}`,
        `組織「${org?.name ?? ''}」から問い合わせ（${SUPPORT_CATEGORIES[r.ticket.category]}）が届きました。\n内容は運営の画面で確認してください：${opsLink(r.ticket.id)}`,
      );
    });
  }
  return { ticket: ticketView(r.ticket), created: r.created };
}

export async function listTickets(ctx: OrgContext) {
  requirePermission(ctx, 'org.view');
  return inOrg(ctx, async (tx) => {
    const rows = await tx
      .select({ t: supportTickets, name: users.displayName })
      .from(supportTickets)
      .leftJoin(users, eq(users.id, supportTickets.createdBy))
      .where(visibleTo(ctx))
      .orderBy(desc(supportTickets.lastMessageAt))
      .limit(100);
    return rows.map((r) => ticketView(r.t, { createdByName: r.name }));
  });
}

export async function getTicket(ctx: OrgContext, ticketId: string) {
  requirePermission(ctx, 'org.view');
  return inOrg(ctx, async (tx) => {
    const t = await loadTicket(tx, ctx, ticketId);
    return { ticket: ticketView(t), messages: await messagesOf(tx, t.id) };
  });
}

export async function replyAsCustomer(ctx: OrgContext, ticketId: string, raw: unknown) {
  requirePermission(ctx, 'org.view');
  const input = ReplyInput.parse(raw);
  const r = await inOrg(ctx, async (tx) => {
    const t = await loadTicket(tx, ctx, ticketId);
    const [m] = await tx
      .insert(supportMessages)
      .values({
        ticketId: t.id,
        orgId: ctx.orgId,
        authorUserId: ctx.userId,
        authorKind: 'customer',
        body: input.body,
        requestId: input.requestId,
      })
      .onConflictDoNothing({ target: [supportMessages.ticketId, supportMessages.requestId] })
      .returning();
    if (m)
      await tx
        .update(supportTickets)
        .set({ status: 'open', lastMessageAt: new Date(), closedAt: null, updatedAt: new Date() })
        .where(eq(supportTickets.id, t.id));
    return { t, created: !!m };
  });
  if (r.created)
    await withSystem(ctx.db, (tx) =>
      notifyOperators(
        tx,
        'support.customer_replied',
        `問い合わせに返信がありました：${r.t.subject}`,
        `内容は運営の画面で確認してください：${opsLink(r.t.id)}`,
      ),
    );
  return getTicket(ctx, ticketId);
}

export async function closeTicketAsCustomer(ctx: OrgContext, ticketId: string) {
  requirePermission(ctx, 'org.view');
  await inOrg(ctx, async (tx) => {
    const t = await loadTicket(tx, ctx, ticketId);
    if (t.status === 'closed') return;
    await tx
      .update(supportTickets)
      .set({ status: 'closed', closedAt: new Date(), updatedAt: new Date() })
      .where(eq(supportTickets.id, t.id));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'support.closed',
      targetType: 'support_ticket',
      targetId: t.id,
      data: { via: 'app' },
    });
  });
  return getTicket(ctx, ticketId);
}

// ---------------------------------------------------------------------------
// 運営者
// ---------------------------------------------------------------------------

export async function opsListTickets(op: OperatorContext, statusRaw: unknown) {
  const status = z.enum(['open', 'answered', 'closed', 'all']).catch('open').parse(statusRaw);
  return withSystem(op.db, async (tx) => {
    const rows = await tx
      .select({ t: supportTickets, orgName: organizations.name, orgSlug: organizations.slug })
      .from(supportTickets)
      .innerJoin(organizations, eq(organizations.id, supportTickets.orgId))
      .where(status === 'all' ? undefined : eq(supportTickets.status, status))
      .orderBy(desc(supportTickets.lastMessageAt))
      .limit(200);
    const counts = await tx
      .select({ status: supportTickets.status, n: sql<number>`count(*)::int` })
      .from(supportTickets)
      .groupBy(supportTickets.status);
    return {
      tickets: rows.map((r) => ({
        ...ticketView(r.t),
        org: { id: r.t.orgId, name: r.orgName, slug: r.orgSlug },
      })),
      counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>,
    };
  });
}

async function opsLoad(tx: Tx, ticketId: string) {
  if (!isUuid(ticketId)) throw notFound('問い合わせ');
  const [r] = await tx
    .select({ t: supportTickets, orgName: organizations.name, orgSlug: organizations.slug })
    .from(supportTickets)
    .innerJoin(organizations, eq(organizations.id, supportTickets.orgId))
    .where(eq(supportTickets.id, ticketId));
  if (!r) throw notFound('問い合わせ');
  return r;
}

export async function opsGetTicket(op: OperatorContext, ticketId: string) {
  return withSystem(op.db, async (tx) => {
    const r = await opsLoad(tx, ticketId);
    return {
      ticket: { ...ticketView(r.t), org: { id: r.t.orgId, name: r.orgName, slug: r.orgSlug } },
      messages: await messagesOf(tx, r.t.id),
    };
  });
}

/** 運営者の返信。作成者（退会していれば所有者）にメールで知らせる */
export async function opsReply(op: OperatorContext, ticketId: string, raw: unknown) {
  const input = ReplyInput.parse(raw);
  await withSystem(op.db, async (tx) => {
    const { t, orgName, orgSlug } = await opsLoad(tx, ticketId);
    if (t.status === 'closed') throw conflict('ticket_closed', '解決済みの問い合わせです');
    const [m] = await tx
      .insert(supportMessages)
      .values({
        ticketId: t.id,
        orgId: t.orgId,
        authorUserId: op.user.id,
        authorKind: 'operator',
        body: input.body,
        requestId: input.requestId,
      })
      .onConflictDoNothing({ target: [supportMessages.ticketId, supportMessages.requestId] })
      .returning();
    if (!m) return;
    await tx
      .update(supportTickets)
      .set({ status: 'answered', lastMessageAt: new Date(), updatedAt: new Date() })
      .where(eq(supportTickets.id, t.id));
    await recordAudit(tx, {
      orgId: t.orgId,
      actorUserId: op.user.id,
      action: 'support.operator_replied',
      targetType: 'support_ticket',
      targetId: t.id,
    });
    const members = (cond: ReturnType<typeof eq>) =>
      tx
        .select({ email: users.email, name: users.displayName, uiLocale: users.uiLocale })
        .from(users)
        .innerJoin(memberships, eq(memberships.userId, users.id))
        .where(and(eq(memberships.orgId, t.orgId), cond));
    // 作成者が退会・離脱していれば、組織の所有者に届ける
    let recipients = t.createdBy ? await members(eq(users.id, t.createdBy)) : [];
    if (recipients.length === 0) recipients = await members(eq(memberships.role, 'owner'));
    const link = `${getConfig().APP_BASE_URL.replace(/\/$/, '')}/app/${orgSlug}/support?ticket=${t.id}`;
    for (const rcp of recipients)
      await queueEmail(tx, {
        to: rcp.email,
        kind: 'support.replied',
        ...memberMail('support.replied', rcp, orgName, {
          about: t.subject,
          answer: input.body,
          url: link,
        }),
      });
  });
  return opsGetTicket(op, ticketId);
}

export async function opsCloseTicket(op: OperatorContext, ticketId: string) {
  await withSystem(op.db, async (tx) => {
    const { t } = await opsLoad(tx, ticketId);
    if (t.status === 'closed') return;
    await tx
      .update(supportTickets)
      .set({ status: 'closed', closedAt: new Date(), updatedAt: new Date() })
      .where(eq(supportTickets.id, t.id));
    await recordAudit(tx, {
      orgId: t.orgId,
      actorUserId: op.user.id,
      action: 'support.closed',
      targetType: 'support_ticket',
      targetId: t.id,
      data: { via: 'ops' },
    });
  });
  return opsGetTicket(op, ticketId);
}
