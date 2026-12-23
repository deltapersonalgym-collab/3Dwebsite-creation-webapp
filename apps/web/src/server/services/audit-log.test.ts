import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner, uniqueEmail } from '../../../test/factories';
import { auditEvents } from '../db/schema';
import { withSystem } from '../db/tenant';
import { listAuditEvents } from './audit-log';
import type { OrgContext } from './context';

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
