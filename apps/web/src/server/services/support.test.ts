import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createOwner, PASSWORD, uniqueEmail } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { runAdminCommand } from '../admin';
import { loadEntitlements } from '../billing/entitlements';
import { resetConfigForTests } from '../config';
import { billingAccounts, emailOutbox, organizations, users } from '../db/schema';
import { withSystem } from '../db/tenant';
import { signUp } from './accounts';
import { resolveOrgContext, type OrgContext } from './context';
import { requireOperator } from './extension-review';
import { acceptInvitation, inviteMember } from './members';
import { opsCustomerDetail, opsListCustomers } from './ops-customers';
import {
  closeTicketAsCustomer,
  createTicket,
  getTicket,
  listTickets,
  opsGetTicket,
  opsListTickets,
  opsReply,
  replyAsCustomer,
} from './support';

const { db, close } = testDb();
afterAll(close);

let owner: Awaited<ReturnType<typeof createOwner>>;
let editor: { ctx: OrgContext; email: string };
let other: Awaited<ReturnType<typeof createOwner>>;
let opEmail: string;

const rid = () => `req_${Math.random().toString(36).slice(2, 12)}`;

beforeAll(async () => {
  owner = await createOwner(db, { orgName: '問い合わせの組織' });
  other = await createOwner(db, { orgName: '別の組織' });
  const email = uniqueEmail('editor');
  const { token } = await inviteMember(owner.ctx, { email, role: 'editor' });
  const { user } = await signUp(db, {
    email,
    password: PASSWORD,
    displayName: '編集 次郎',
    orgName: '個人',
  });
  await acceptInvitation(db, user.id, token);
  editor = { ctx: await resolveOrgContext(db, user.id, owner.org.id, 'org.view'), email };
  const op = await createOwner(db, { orgName: '運営' });
  opEmail = op.user.email;
  await runAdminCommand(db, ['operator', 'grant', opEmail]);
});

async function operator() {
  const [u] = await withSystem(db, (tx) => tx.select().from(users).where(eq(users.email, opEmail)));
  return requireOperator(db, u!);
}

async function mails(to: string, kind: string) {
  return withSystem(db, (tx) =>
    tx
      .select()
      .from(emailOutbox)
      .where(and(eq(emailOutbox.toAddress, to), eq(emailOutbox.kind, kind))),
  );
}

describe('問い合わせ対応', () => {
  it('作成の再送は1件。運営者への知らせには本文を載せない', async () => {
    const requestId = rid();
    const body = {
      category: 'billing',
      subject: '請求書の宛名',
      body: '宛名を株式会社テストにしたい（電話 090-0000-0000）',
      requestId,
    };
    const a = await createTicket(editor.ctx, body);
    const b = await createTicket(editor.ctx, body);
    expect(a.created).toBe(true);
    expect(b).toMatchObject({ created: false, ticket: { id: a.ticket.id } });
    const notices = await mails(opEmail, 'support.created');
    expect(notices.length).toBeGreaterThanOrEqual(1);
    const mine = notices.filter((m) => m.subject.includes('請求書の宛名'));
    expect(mine).toHaveLength(1);
    expect(mine[0]!.bodyText).not.toContain('090-0000-0000');
  });

  it('編集者は自分の問い合わせだけ、所有者は組織のすべてを見られる。別の組織からは見えない', async () => {
    const own = await createTicket(owner.ctx, {
      category: 'technical',
      subject: '所有者の質問',
      body: '公開の手順',
      requestId: rid(),
    });
    const editorList = await listTickets(editor.ctx);
    expect(editorList.map((t) => t.subject)).not.toContain('所有者の質問');
    await expect(getTicket(editor.ctx, own.ticket.id)).rejects.toMatchObject({ status: 404 });
    const ownerList = await listTickets(owner.ctx);
    expect(ownerList.map((t) => t.subject)).toEqual(
      expect.arrayContaining(['所有者の質問', '請求書の宛名']),
    );
    await expect(getTicket(other.ctx, own.ticket.id)).rejects.toMatchObject({ status: 404 });
  });

  it('運営者の返信は作成者にメールで届き、顧客の返信で再び運営者の対応待ちになる', async () => {
    const t = await createTicket(editor.ctx, {
      category: 'account',
      subject: 'メンバーの追加',
      body: '上限について',
      requestId: rid(),
    });
    const op = await operator();
    const queue = await opsListTickets(op, 'open');
    expect(queue.tickets.map((x) => x.id)).toContain(t.ticket.id);
    const reqId = rid();
    await opsReply(op, t.ticket.id, { body: 'プランの変更で増やせます。', requestId: reqId });
    await opsReply(op, t.ticket.id, { body: 'プランの変更で増やせます。', requestId: reqId });
    const detail = await opsGetTicket(op, t.ticket.id);
    expect(detail.ticket.status).toBe('answered');
    expect(detail.messages.filter((m) => m.authorKind === 'operator')).toHaveLength(1);
    // 顧客の画面では運営者の個人名を出さない
    const seen = await getTicket(editor.ctx, t.ticket.id);
    expect(seen.messages.at(-1)).toMatchObject({
      authorKind: 'operator',
      authorName: '運営チーム',
    });
    const replied = (await mails(editor.email, 'support.replied')).filter((m) =>
      m.subject.includes('メンバーの追加'),
    );
    expect(replied).toHaveLength(1);
    expect(replied[0]!.bodyText).toContain('プランの変更で増やせます。');

    await closeTicketAsCustomer(editor.ctx, t.ticket.id);
    const reopened = await replyAsCustomer(editor.ctx, t.ticket.id, {
      body: 'もう1点',
      requestId: rid(),
    });
    expect(reopened.ticket.status).toBe('open');
  });

  it('運営者でなければ運営の一覧・顧客管理は使えない', async () => {
    const [u] = await withSystem(db, (tx) =>
      tx.select().from(users).where(eq(users.id, owner.user.id)),
    );
    expect(() => requireOperator(db, u!)).toThrowError(/運営者だけ/);
  });

  it('顧客管理：契約の状態・利用量・問い合わせを組織ごとに確かめられる', async () => {
    const op = await operator();
    const list = await opsListCustomers(op, '問い合わせの組織');
    const row = list.customers.find((c) => c.id === owner.org.id)!;
    expect(row).toMatchObject({ members: 2, state: 'unmanaged' });
    expect(row.openTickets).toBeGreaterThanOrEqual(1);
    const detail = await opsCustomerDetail(op, owner.org.id);
    expect(detail.owners.map((o) => o.email)).toEqual([owner.user.email]);
    expect(detail.tickets.length).toBeGreaterThanOrEqual(2);
  });

  it('顧客管理の一覧：契約の状態と AI の上限は、組織ごとに計算したものと同じ', async () => {
    const op = await operator();
    const orgName = `一覧の照合 ${rid()}`;
    const orgs = [];
    for (let i = 0; i < 4; i++) orgs.push((await createOwner(db, { orgName })).org.id);
    const [, paid, budget, deleting] = orgs;
    await withSystem(db, async (tx) => {
      await tx.insert(billingAccounts).values({
        orgId: paid!,
        plan: 'personal',
        subscriptionStatus: 'active',
        currentPeriodEnd: new Date('2031-01-01T00:00:00Z'),
      });
      const set = (id: string, values: Partial<typeof organizations.$inferInsert>) =>
        tx.update(organizations).set(values).where(eq(organizations.id, id));
      await set(budget!, { aiMonthlyBudgetYen: 1234 });
      await set(deleting!, { deletionScheduledFor: new Date('2031-01-01T00:00:00Z') });
    });
    vi.stubEnv('BILLING_DRIVER', 'stripe');
    resetConfigForTests();
    try {
      const { customers } = await opsListCustomers(op, orgName);
      expect(customers.map((c) => c.id).sort()).toEqual([...orgs].sort());
      for (const c of customers) {
        const e = await withSystem(db, (tx) => loadEntitlements(tx, c.id));
        expect(c).toMatchObject({
          state: e.state,
          plan: e.plan,
          source: e.source,
          periodEnd: e.periodEnd,
          purgeAfter: e.purgeAfter,
          aiBudgetYen: e.limits.aiMonthlyBudgetYen,
        });
      }
      const of = (id: string | undefined) => customers.find((c) => c.id === id);
      expect(of(paid)).toMatchObject({ plan: 'personal', subscriptionStatus: 'active' });
      expect(of(budget)).toMatchObject({ plan: 'free', aiBudgetYen: 1234 });
    } finally {
      vi.unstubAllEnvs();
      resetConfigForTests();
    }
  });
});
