import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner, uniqueEmail } from '../../../test/factories';
import { runAdminCommand } from '../admin';
import { auditEvents, users } from '../db/schema';
import { withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { auditEventsCsv, listAuditEvents } from './audit-log';
import type { OrgContext } from './context';
import { requireOperator } from './extension-review';
import { createExportHandler, downloadExportPart, requestExport } from './org-data';
import { createSite } from './sites';
import { closeTicketAsCustomer, createTicket, opsCloseTicket, opsReply } from './support';
import { resumeSite, stopSite } from './suspension';

const { db, close } = testDb();
afterAll(close);

type Event = Partial<typeof auditEvents.$inferInsert> & { at: string };

const record = (orgId: string, events: Event[]) =>
  withSystem(db, (tx) =>
    tx
      .insert(auditEvents)
      .values(
        events.map(({ at, ...e }) => ({
          orgId,
          action: 'site.update',
          targetType: 'site',
          createdAt: sql`${at}::timestamptz`,
          ...e,
        })),
      )
      .returning({ id: auditEvents.id }),
  );

describe('audit log', () => {
  let ctx: OrgContext;
  let own: string;
  let colleague: string;
  let stranger: string;
  beforeAll(async () => {
    const [a, b, c] = [await createOwner(db), await createOwner(db), await createOwner(db)];
    ctx = a.ctx;
    own = a.user.id;
    colleague = b.user.id;
    stranger = c.user.id;
    await record(c.org.id, [
      { at: '2026-03-01T00:00:00Z', actorUserId: stranger, actorName: 'よその組織の人' },
    ]);
  });

  it('pages through events of the same moment without leaving any out', async () => {
    // The events of one transaction share their time to the microsecond
    const at = '2026-01-01T00:00:00.123456Z';
    const recorded = await record(
      ctx.orgId,
      Array.from({ length: 7 }, () => ({ at, action: 'forms.settings' })),
    );
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listAuditEvents(ctx, { category: 'forms', limit: 3, cursor });
      seen.push(...page.events.map((e) => e.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor && seen.length < 20);
    expect(seen).toHaveLength(7);
    expect(new Set(seen)).toEqual(new Set(recorded.map((r) => r.id)));
  });

  it('still accepts a position with milliseconds, and refuses anything else', async () => {
    const position = (text: string) => Buffer.from(text).toString('base64url');
    const id = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const page = await listAuditEvents(ctx, {
      category: 'forms',
      cursor: position(`2026-01-01T00:00:00.124Z|${id}`),
    });
    expect(page.events).toHaveLength(7);
    for (const cursor of ['yesterday|' + id, '2026-01-01T00:00:00.124Z|1', '|', id])
      await expect(listAuditEvents(ctx, { cursor: position(cursor) })).rejects.toMatchObject({
        status: 400,
      });
  });

  it('finds the events of a category by the start of their name', async () => {
    await record(ctx.orgId, [
      { at: '2026-02-01T00:00:00Z', action: 'fact_sync.create' },
      { at: '2026-02-02T00:00:00Z', action: 'asset.upload' },
      { at: '2026-02-03T00:00:00Z', action: 'factory.reset' },
      { at: '2026-02-04T00:00:00Z', action: 'my.asset.upload' },
    ]);
    const page = await listAuditEvents(ctx, { category: 'content' });
    expect(page.events.map((e) => e.action)).toEqual(['asset.upload', 'fact_sync.create']);
  });

  it('offers each person of the organization once, with the newest name', async () => {
    const email = uniqueEmail();
    await record(ctx.orgId, [
      { at: '2026-03-01T00:00:00Z', actorUserId: colleague, actorName: '旧姓', actorEmail: '-' },
      { at: '2026-03-03T00:00:00Z', actorUserId: colleague, actorName: '新姓', actorEmail: email },
      { at: '2026-03-02T00:00:00Z', actorUserId: colleague, actorName: '旧姓', actorEmail: '-' },
      { at: '2026-03-04T00:00:00Z', actorUserId: null, actorName: null },
    ]);
    const { actors } = await listAuditEvents(ctx, { limit: 1 });
    expect(actors).toHaveLength(2);
    expect(actors).toContainEqual({ userId: colleague, name: '新姓', email });
    expect(actors.map((a) => a.userId)).toContain(own);
    expect(actors.map((a) => a.userId)).not.toContain(stranger);
  });

  it('has nobody to offer when only the system acted', async () => {
    const quiet = await createOwner(db);
    await withSystem(db, async (tx) => {
      await tx.execute(sql`select set_config('app.audit_purge', 'on', true)`);
      await tx.delete(auditEvents).where(eq(auditEvents.orgId, quiet.org.id));
    });
    await record(quiet.org.id, [{ at: '2026-03-01T00:00:00Z', action: 'site.publish' }]);
    expect(await listAuditEvents(quiet.ctx, {})).toMatchObject({
      events: [{ action: 'site.publish' }],
      actors: [],
      nextCursor: null,
    });
  });
});

describe('what the operators did', () => {
  const REASON = '他社のログイン画面になりすましています';
  const TEAM = { byOperator: true, actorUserId: null, actorName: null, actorEmail: null };
  let customer: Awaited<ReturnType<typeof createOwner>>;
  let op: ReturnType<typeof requireOperator>;
  let siteId: string;
  let operator: typeof customer;
  /** What must not be found anywhere */
  let person: string[];

  beforeAll(async () => {
    customer = await createOwner(db, { orgName: 'お客様' });
    operator = await createOwner(db);
    await runAdminCommand(db, ['operator', 'grant', operator.user.email]);
    await db.update(users).set({ displayName: '運営 花子' }).where(eq(users.id, operator.user.id));
    const [user] = await db.select().from(users).where(eq(users.id, operator.user.id));
    op = requireOperator(db, user!);
    person = [user!.id, user!.email, '運営 花子'];

    ({
      site: { id: siteId },
    } = await createSite(customer.ctx, { name: 'Kiln' }));
    await stopSite(op, siteId, REASON);
    await resumeSite({ db, user: null }, siteId);
    const ask = async () =>
      (
        await createTicket(customer.ctx, {
          category: 'other',
          subject: 'Domain',
          body: 'How?',
          requestId: `req_${randomUUID()}`,
        })
      ).ticket.id;
    const ticket = await ask();
    await opsReply(op, ticket, { body: 'Like this', requestId: `req_${randomUUID()}` });
    await opsCloseTicket(op, ticket);
    await closeTicketAsCustomer(customer.ctx, await ask());
    await record(customer.org.id, [
      // As they were recorded before
      ...['billing.operator_reconciled', 'extension.reject', 'support.closed'].map((action) => ({
        at: '2026-04-01T00:00:00Z',
        ...{ action, actorUserId: user!.id, actorName: '運営 花子', actorEmail: user!.email },
      })),
    ]);
  });

  it('is shown to the customer as done by the team, without a name or an address', async () => {
    const page = await listAuditEvents(customer.ctx, { limit: 200 });
    const by = (action: string) => page.events.filter((e) => e.action === action);
    for (const action of [
      'site.suspend',
      'site.resume',
      'support.operator_replied',
      'billing.operator_reconciled',
      'extension.reject',
    ])
      expect(by(action), action).toMatchObject([TEAM]);
    expect(by('site.suspend')[0]!.data).toMatchObject({ reason: REASON });
    // One by the customer, one by an operator, and one by an operator from before
    expect(by('support.closed').map((e) => e.byOperator)).toEqual([false, true, true]);
    expect(by('support.closed')[0]).toMatchObject({ actorEmail: customer.user.email });
    expect(by('site.create')).toMatchObject([{ byOperator: false, actorUserId: customer.user.id }]);

    expect(page.actors.map((a) => a.userId)).toEqual([customer.user.id]);
    const csv = await auditEventsCsv(customer.ctx, {});
    expect(csv.split('\r\n').filter((l) => l.includes(',運営チーム,,'))).toHaveLength(7);
    for (const text of [JSON.stringify(page), csv])
      for (const secret of person) expect(text).not.toContain(secret);
  });

  it('can be filtered as that of the team, and not as that of a person', async () => {
    const team = await listAuditEvents(customer.ctx, { actorUserId: 'operator' });
    expect(team.events).toHaveLength(7);
    for (const e of team.events) expect(e).toMatchObject(TEAM);
    // Who guesses the ID learns nothing
    expect((await listAuditEvents(customer.ctx, { actorUserId: op.user.id })).events).toEqual([]);
  });

  it('is in the export in the same way', async () => {
    await db.update(users).set({ uiLocale: 'en' }).where(eq(users.id, customer.user.id));
    const { export: x } = await requestExport(customer.ctx);
    const worker = new JobWorker({
      db,
      handlers: [createExportHandler()],
      orgIds: [customer.org.id],
    });
    while (await worker.runOnce());
    const { body } = await downloadExportPart(customer.ctx, x.id, '1');
    const zip = unzipSync(new Uint8Array(body));
    const text = strFromU8(zip['audit-events.jsonl']!);
    const lines = text
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { action: string; actorName: string; actorEmail: string });
    expect(
      lines.filter((l) => l.actorName === 'Support team' && l.actorEmail === null),
    ).toHaveLength(7);
    expect(lines.find((l) => l.action === 'site.create')).toMatchObject({
      actorEmail: customer.user.email,
    });
    for (const secret of person) expect(text).not.toContain(secret);
  });

  it('keeps the person in the records of the platform', async () => {
    const [stop] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.targetId, siteId), eq(auditEvents.action, 'site.suspend'))),
    );
    expect(stop).toMatchObject({ actorUserId: op.user.id, actorName: '運営 花子' });
  });

  it('leaves operators their name for what they do in their own organization', async () => {
    await createSite(operator.ctx, { name: 'Our site' });
    const { ticket } = await createTicket(operator.ctx, {
      ...{ category: 'other', subject: 'Domain', body: 'How?' },
      requestId: `req_${randomUUID()}`,
    });
    await closeTicketAsCustomer(operator.ctx, ticket.id);
    const { events, actors } = await listAuditEvents(operator.ctx, {});
    for (const action of ['site.create', 'support.closed'])
      expect(events.find((e) => e.action === action)).toMatchObject({
        byOperator: false,
        actorName: '運営 花子',
      });
    expect(actors.map((a) => a.userId)).toEqual([op.user.id]);
  });
});
