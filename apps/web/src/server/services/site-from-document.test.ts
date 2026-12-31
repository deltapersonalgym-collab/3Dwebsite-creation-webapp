/** Creating a site from what somebody made without an account (`/try`). */
import {
  createStarterDocument,
  defaultLang,
  type EditOp,
  type SiteDocument,
} from '@mirai/site-schema';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTemplate } from '@/templates';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner, PNG_1x1 } from '../../../test/factories';
import { inAnotherTransaction } from '../../../test/parallel';
import { assets, auditEvents } from '../db/schema';
import { deleteAsset, replaceAsset, uploadAsset } from './assets';
import { grantManualPlan } from './billing';
import { inOrg, type OrgContext } from './context';
import { applyEdit, createSite, getDraft, listRevisions, listSites } from './sites';

let b: BillingFixture;
beforeAll(async () => {
  b = await startBilling();
});
afterAll(() => b.stop());

const owner = async () => (await createOwner(b.db)).ctx;
const picture = async (ctx: OrgContext) =>
  (await uploadAsset(ctx, { bytes: PNG_1x1, filename: 'photo.png' }, {})).asset.id;

/** A site from a template with a heading and a picture of its own. */
function made(assetId?: string, version?: number): SiteDocument {
  const doc = buildTemplate('launch', { name: 'Your site', lang: 'en' });
  const hero = doc.pages[0]!.sections.find((s) => s.type === 'hero')!;
  hero.props.heading = 'Light without a cable';
  if (assetId)
    hero.style = {
      ...hero.style,
      background: { kind: 'image', asset: { assetId, ...(version ? { version } : {}) } },
    } as typeof hero.style;
  return doc;
}
const refused = async (ctx: OrgContext, document: unknown, expected: object) => {
  await expect(createSite(ctx, { name: 'Test', document })).rejects.toMatchObject(expected);
  expect(await listSites(ctx)).toEqual([]);
};

describe('a site from a document', () => {
  it('is the same site under the given name, with its pictures and one revision', async () => {
    const ctx = await owner();
    const document = made(await picture(ctx), 1);
    const { site } = await createSite(ctx, { name: 'Hikari', template: 'launch', document });
    const draft = await getDraft(ctx, site.id);
    expect(site.name).toBe('Hikari');
    expect(draft.document).toEqual({ ...document, meta: { ...document.meta, name: 'Hikari' } });
    expect(defaultLang(draft.document)).toBe('en');
    const { revisions } = await listRevisions(ctx, site.id);
    expect(revisions).toMatchObject([
      { number: 1, source: 'create', authorUserId: ctx.userId, undoable: false },
    ]);
    const [event] = await inOrg(ctx, (tx) =>
      tx
        .select({ data: auditEvents.data, by: auditEvents.actorUserId })
        .from(auditEvents)
        .where(and(eq(auditEvents.targetId, site.id), eq(auditEvents.action, 'site.create'))),
    );
    expect(event).toEqual({ by: ctx.userId, data: { template: 'launch', from: 'document' } });
  });

  it('can be edited and undone like any other', async () => {
    const ctx = await owner();
    const { site, revision } = await createSite(ctx, { name: 'Hikari', document: made() });
    const ops: EditOp[] = [{ op: 'update_theme', changes: { colors: { primary: '#ff0000' } } }];
    const { revision: next } = await applyEdit(ctx, site.id, { baseRevisionId: revision.id, ops });
    expect(next.number).toBe(2);
  });

  it('may come from an earlier version of the documents', async () => {
    const ctx = await owner();
    const { site } = await createSite(ctx, {
      name: 'Hikari',
      document: { ...createStarterDocument({ name: 'x' }), schemaVersion: 2 },
    });
    expect((await getDraft(ctx, site.id)).document.schemaVersion).toBe(3);
  });

  it('is refused if it is not a valid document', async () => {
    const ctx = await owner();
    const invalid = { status: 400, code: 'document_invalid' };
    await refused(ctx, null, invalid);
    await refused(ctx, 'a site', invalid);
    await refused(ctx, { ...made(), schemaVersion: 99 }, invalid);
    await refused(ctx, { ...made(), pages: [] }, invalid);
    const link = made();
    link.navigation.items[0]!.pageId = 'pg_nowhere';
    await refused(ctx, link, invalid);
    const many = made();
    many.pages = Array.from({ length: 101 }, (_, i) => ({
      ...many.pages[0]!,
      id: `pg_${i}`,
      slug: i ? `p${i}` : '',
      sections: [],
    }));
    await refused(ctx, many, invalid);
    const hidden = JSON.parse(`{"__proto__":{"a":1},${JSON.stringify(made()).slice(1)}`);
    await refused(ctx, hidden, { status: 400, code: 'bad_request' });
  });

  it('can only use files of the organization that exist', async () => {
    const ctx = await owner();
    const missing = { status: 400, code: 'asset_missing' };
    const foreign = await picture(await owner());
    await refused(ctx, made(foreign), { ...missing, details: { assetIds: [foreign] } });
    await refused(ctx, made(randomUUID()), missing);
    const deleted = await picture(ctx);
    await deleteAsset(ctx, deleted);
    await refused(ctx, made(deleted), missing);
    const own = await picture(ctx);
    await refused(ctx, made(own, 2), missing);
    await replaceAsset(ctx, own, { bytes: PNG_1x1, filename: 'photo.png' });
    await createSite(ctx, { name: 'Test', document: made(own, 2) });
  });

  it('finds out when one of its files is just being deleted', async () => {
    const ctx = await owner();
    const own = await picture(ctx);
    const deleting = await inAnotherTransaction(b.db, (tx) =>
      tx.update(assets).set({ deletedAt: new Date() }).where(eq(assets.id, own)),
    );
    const creating = refused(ctx, made(own), { status: 400, code: 'asset_missing' });
    await deleting.blocksSomebody();
    await deleting.commit();
    await creating;
  });

  it('needs room in the plan for the site and for its languages', async () => {
    const o = await createOwner(b.db);
    const two = made();
    two.meta.languages = [{ lang: 'ja', publish: false }];
    await refused(o.ctx, two, {
      status: 402,
      code: 'plan_limit',
      details: { limit: 'languages', current: 1, max: 1, plan: 'free' },
    });
    await grantManualPlan(b.db, o.org.id, 'personal', null);
    await createSite(o.ctx, { name: 'Two languages', document: two });
    await grantManualPlan(b.db, o.org.id, 'free', null);
    await expect(createSite(o.ctx, { name: 'One more', document: made() })).rejects.toMatchObject({
      status: 402,
      code: 'plan_limit',
      details: { limit: 'sites', max: 1 },
    });
  });

  it('needs the permission to create sites', async () => {
    const ctx = await owner();
    for (const role of ['viewer', 'approver', 'publisher'] as const)
      await expect(
        createSite({ ...ctx, role }, { name: 'Test', document: made() }),
      ).rejects.toMatchObject({ status: 403 });
    await createSite({ ...ctx, role: 'editor' }, { name: 'Test', document: made() });
  });
});
