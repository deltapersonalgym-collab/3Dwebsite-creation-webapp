/** The same request to make a site, sent again because its answer got lost */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTemplate } from '@/templates';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import { auditEvents, memberships } from '../db/schema';
import { withSystem } from '../db/tenant';
import { inOrg, resolveOrgContext, type OrgContext } from './context';
import { applyEdit, createSite, listSites, updateSite } from './sites';

let b: BillingFixture;
beforeAll(async () => {
  b = await startBilling();
});
afterAll(() => b.stop());

const owner = async () => (await createOwner(b.db)).ctx;
const aSite = () => ({ name: 'Hikari', template: 'launch', requestId: `site_${randomUUID()}` });
const made = (ctx: OrgContext) =>
  inOrg(ctx, (tx) =>
    tx
      .select({ id: auditEvents.targetId })
      .from(auditEvents)
      .where(and(eq(auditEvents.orgId, ctx.orgId), eq(auditEvents.action, 'site.create'))),
  );

describe('a request for a site that is sent again', () => {
  it('gets the site that is there, although the plan has no room for another one', async () => {
    const ctx = await owner();
    const request = aSite();
    const { site, revision } = await createSite(ctx, request);
    const again = await createSite(ctx, request);
    expect(again).toMatchObject({ site: { id: site.id }, revision: { id: revision.id } });
    expect(await made(ctx)).toEqual([{ id: site.id }]);

    // Somebody has gone on with the site meanwhile
    const { revision: next } = await applyEdit(ctx, site.id, {
      baseRevisionId: revision.id,
      ops: [{ op: 'update_theme', changes: { colors: { primary: '#ff0000' } } }],
    });
    expect(await createSite(ctx, request)).toMatchObject({ revision: { id: next.id } });
    await updateSite(ctx, site.id, { archived: true });
    expect(await createSite(ctx, request)).toMatchObject({ site: { id: site.id } });
    expect(await listSites(ctx)).toEqual([]);

    await createSite(ctx, aSite());
    await expect(createSite(ctx, aSite())).rejects.toMatchObject({ code: 'plan_limit' });
  });

  it.each([
    ['with a limit', 'stripe'],
    ['without one', undefined],
  ])('makes one site when the first is still on its way, %s', async (_, BILLING_DRIVER) => {
    const ctx = await owner();
    b.configure({ BILLING_DRIVER });
    try {
      const request = aSite();
      const all = await Promise.all([1, 2, 3].map(() => createSite(ctx, request)));
      expect(new Set(all.map((r) => r.site.id)).size).toBe(1);
      expect(await made(ctx)).toHaveLength(1);
    } finally {
      b.configure(b.settings);
    }
  });

  it('starts anew if the first attempt was refused', async () => {
    const ctx = await owner();
    const request = aSite();
    const document = buildTemplate('launch', { name: 'Hikari', lang: 'en' });
    await expect(createSite(ctx, { ...request, document: { pages: [] } })).rejects.toMatchObject({
      code: 'document_invalid',
    });
    const { site } = await createSite(ctx, { ...request, document });
    expect(await made(ctx)).toEqual([{ id: site.id }]);
  });

  it('is known to the person who sent it and in this organization only', async () => {
    const mine = await createOwner(b.db);
    const other = await createOwner(b.db);
    const request = aSite();
    const { site } = await createSite(mine.ctx, request);
    expect((await createSite(other.ctx, request)).site.id).not.toBe(site.id);

    await withSystem(b.db, (tx) =>
      tx
        .insert(memberships)
        .values({ orgId: mine.org.id, userId: other.user.id, role: 'editor' as const }),
    );
    const ctx = await resolveOrgContext(b.db, other.user.id, mine.org.id, 'org.view');
    await expect(createSite(ctx, request)).rejects.toMatchObject({
      status: 409,
      code: 'request_id_conflict',
    });
  });

  it('needs an id that can be one', async () => {
    const ctx = await owner();
    for (const requestId of ['short', 'with a space', 'x'.repeat(101)])
      await expect(createSite(ctx, { ...aSite(), requestId })).rejects.toThrow('操作の識別子');
    expect(await made(ctx)).toEqual([]);
  });
});
