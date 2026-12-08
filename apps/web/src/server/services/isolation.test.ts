import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner, PNG_1x1 } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { sites } from '../db/schema';
import { asSystemWithin, withOrg, withSystem } from '../db/tenant';
import { uploadAsset, getAsset, readAssetFile } from './assets';
import { resolveOrgContext, type OrgContext } from './context';
import { createFact, listFacts } from './facts';
import { applyEdit, createSite, getDraft, listRevisions, listSites } from './sites';

const { db, close } = testDb();
afterAll(close);

/**
 * 組織間分離（R10 の前提）。2組織で別サイト・素材・事業情報を作り、
 * アプリ層（org_id 条件）と DB 層（RLS）の両方で他組織のデータが見えないことを確かめる。
 */
describe('組織間分離', () => {
  let a: { ctx: OrgContext; siteId: string; assetId: string };
  let b: { ctx: OrgContext; siteId: string; userId: string };

  beforeAll(async () => {
    const ownerA = await createOwner(db, { orgName: '組織A' });
    const ownerB = await createOwner(db, { orgName: '組織B' });
    const siteA = await createSite(ownerA.ctx, { name: 'Aのサイト' });
    const siteB = await createSite(ownerB.ctx, { name: 'Bのサイト' });
    const assetA = await uploadAsset(
      ownerA.ctx,
      { bytes: PNG_1x1, filename: 'a.png' },
      { rights: 'owned' },
    );
    await createFact(ownerA.ctx, siteA.site.id, {
      category: 'pricing',
      label: '価格',
      value: '10万円',
    });
    a = { ctx: ownerA.ctx, siteId: siteA.site.id, assetId: assetA.asset.id };
    b = { ctx: ownerB.ctx, siteId: siteB.site.id, userId: ownerB.user.id };
  });

  it('前提：アプリの DB ロールは RLS を迂回できない', async () => {
    const r = await db.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
      sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
    );
    expect(r.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('一覧には自組織のサイトだけが出る', async () => {
    expect((await listSites(a.ctx)).map((s) => s.id)).toEqual([a.siteId]);
    expect((await listSites(b.ctx)).map((s) => s.id)).toEqual([b.siteId]);
  });

  it('他組織のサイト・版・素材・事業情報をIDで指定しても 404', async () => {
    await expect(getDraft(b.ctx, a.siteId)).rejects.toMatchObject({ status: 404 });
    await expect(listRevisions(b.ctx, a.siteId)).rejects.toMatchObject({ status: 404 });
    await expect(getAsset(b.ctx, a.assetId)).rejects.toMatchObject({ status: 404 });
    await expect(readAssetFile(b.ctx, a.assetId)).rejects.toMatchObject({ status: 404 });
    await expect(listFacts(b.ctx, a.siteId)).rejects.toMatchObject({ status: 404 });
    const draftB = await getDraft(b.ctx, b.siteId);
    await expect(
      applyEdit(b.ctx, a.siteId, {
        baseRevisionId: draftB.revision.id,
        ops: [{ op: 'update_meta', changes: { name: '乗っ取り' } }],
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('所属していない組織のコンテキストは作れない', async () => {
    await expect(resolveOrgContext(db, b.userId, a.ctx.orgId, 'site.view')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('DB層：組織未設定のクエリは組織データを1行も返さない', async () => {
    const rows = await db.select().from(sites);
    expect(rows).toHaveLength(0);
  });

  it('DB層：一部だけ組織をまたぐ処理の後は元の範囲に戻る（system の中では system のまま）', async () => {
    const inOrgAfter = await withOrg(db, b.ctx.orgId, async (tx) => {
      const all = await asSystemWithin(tx, () => tx.select({ id: sites.id }).from(sites));
      expect(all.map((r) => r.id)).toEqual(expect.arrayContaining([a.siteId, b.siteId]));
      return tx.select({ id: sites.id }).from(sites);
    });
    expect(inOrgAfter.map((r) => r.id)).toEqual([b.siteId]);
    const inSystemAfter = await withSystem(db, async (tx) => {
      await asSystemWithin(tx, async () => null);
      return tx.select({ id: sites.id }).from(sites);
    });
    expect(inSystemAfter.map((r) => r.id)).toEqual(expect.arrayContaining([a.siteId, b.siteId]));
  });

  it('DB層：別組織のスコープからは読めず、別組織IDでの書き込みも拒否される', async () => {
    const visible = await withOrg(db, b.ctx.orgId, (tx) => tx.select({ id: sites.id }).from(sites));
    expect(visible.map((r) => r.id)).toEqual([b.siteId]);
    await expect(
      withOrg(db, b.ctx.orgId, (tx) =>
        tx
          .insert(sites)
          .values({ orgId: a.ctx.orgId, name: '侵入', slug: 'intrude', subdomain: 'intrude-0' }),
      ),
    ).rejects.toThrow();
    const updated = await withOrg(db, b.ctx.orgId, (tx) =>
      tx.execute(sql`update sites set name = '改ざん' where id = ${a.siteId}`),
    );
    expect(updated.rowCount).toBe(0);
    expect((await getDraft(a.ctx, a.siteId)).site.name).toBe('Aのサイト');
  });
});
