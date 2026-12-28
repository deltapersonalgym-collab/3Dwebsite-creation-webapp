import { and, asc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { testDb } from '../../../test/db';
import { deleteFilesOf } from '../../../test/deleted-files';
import { createOwner, minimalGlb, PNG_1x1 } from '../../../test/factories';
import { inAnotherTransaction } from '../../../test/parallel';
import { usageCounts } from '../billing/usage';
import { assets, assetVersions } from '../db/schema';
import { getStorage } from '../storage';
import { filesOfVersion } from '../storage/asset-files';
import {
  deleteAsset,
  readAssetFile,
  readAssetThumbnail,
  replaceAsset,
  updateAssetMeta,
  uploadAsset,
} from './assets';
import { inOrg, type OrgContext } from './context';

const { db, close } = testDb();
afterAll(close);

const png = (background: string) =>
  sharp({ create: { width: 900, height: 600, channels: 3, background } })
    .png()
    .toBuffer();

const usedBytes = async (ctx: OrgContext) =>
  (await inOrg(ctx, (tx) => usageCounts(tx, ctx.orgId))).storageBytes;

const versionsOf = (ctx: OrgContext, assetId: string) =>
  inOrg(ctx, (tx) =>
    tx
      .select()
      .from(assetVersions)
      .where(eq(assetVersions.assetId, assetId))
      .orderBy(asc(assetVersions.version)),
  );

/** What the storage still holds of the files of these versions, after the job that deletes files has run */
async function filesLeft(ctx: OrgContext, versions: { storageKey: string }[]) {
  await deleteFilesOf(db, ctx.orgId);
  const keys = versions.flatMap((v) => filesOfVersion(v.storageKey));
  const found = await Promise.all(keys.map((key) => getStorage().head(key)));
  return keys.filter((_, i) => found[i]);
}

/** A picture that was replaced once. Lists have shown both versions, so each has its small picture too */
async function replacedPicture(ctx: OrgContext) {
  const { asset } = await uploadAsset(
    ctx,
    { bytes: await png('#336699'), filename: 'a.png' },
    { rights: 'owned' },
  );
  await replaceAsset(ctx, asset.id, { bytes: await png('#996633'), filename: 'b.png' });
  for (const v of [1, 2]) await readAssetThumbnail(ctx, asset.id, v);
  return asset.id;
}

describe('deleting an asset', () => {
  it('frees the space of all its versions and takes their files', async () => {
    const { ctx } = await createOwner(db);
    const kept = await uploadAsset(ctx, { bytes: PNG_1x1, filename: 'kept.png' }, {});
    const id = await replacedPicture(ctx);
    const versions = await versionsOf(ctx, id);
    expect(versions).toHaveLength(2);
    const sizes = versions.map((v) => v.size);
    expect(await usedBytes(ctx)).toBe(PNG_1x1.length + sizes[0]! + sizes[1]!);

    await deleteAsset(ctx, id);
    expect(await usedBytes(ctx)).toBe(PNG_1x1.length);
    expect(await filesLeft(ctx, versions)).toEqual([]);
    expect(await getStorage().head(kept.version.storageKey)).not.toBeNull();
    // The rows stay, because approvals look at who made a version and when
    expect(await versionsOf(ctx, id)).toMatchObject([
      { version: 1, createdBy: ctx.userId, deletedAt: expect.any(Date) },
      { version: 2, createdBy: ctx.userId, deletedAt: expect.any(Date) },
    ]);
  });

  it('leaves the files where they are when it is refused', async () => {
    const { ctx } = await createOwner(db);
    const { ctx: other } = await createOwner(db);
    const id = await replacedPicture(ctx);
    const versions = await versionsOf(ctx, id);
    await expect(deleteAsset(other, id)).rejects.toMatchObject({ status: 404 });
    expect(await filesLeft(ctx, versions)).toHaveLength(4);
    expect((await versionsOf(ctx, id)).every((v) => !v.deletedAt)).toBe(true);
  });

  it('and replacing it at the same moment leaves no version that nobody can see but everybody pays for', async () => {
    const { ctx } = await createOwner(db);
    const { asset, version } = await uploadAsset(ctx, { bytes: PNG_1x1, filename: 'a.png' }, {});
    // Somebody else is deleting it, and is not done yet
    const now = new Date();
    const deleting = await inAnotherTransaction(db, async (tx) => {
      await tx.update(assets).set({ deletedAt: now }).where(eq(assets.id, asset.id));
      await tx
        .update(assetVersions)
        .set({ deletedAt: now })
        .where(eq(assetVersions.id, version.id));
    });
    const replacing = replaceAsset(ctx, asset.id, { bytes: PNG_1x1, filename: 'b.png' }).catch(
      (err: unknown) => err,
    );
    await deleting.blocksSomebody();
    await deleting.commit();
    expect(await replacing).toMatchObject({ status: 404 });
    expect(await usedBytes(ctx)).toBe(0);
  });

  it('takes a version too that somebody has just added', async () => {
    const { ctx } = await createOwner(db);
    const { asset } = await uploadAsset(ctx, { bytes: PNG_1x1, filename: 'a.png' }, {});
    const replacing = await inAnotherTransaction(db, async (tx) => {
      const [v] = await tx
        .select()
        .from(assetVersions)
        .where(and(eq(assetVersions.assetId, asset.id), eq(assetVersions.version, 1)));
      const { id: _, ...values } = v!;
      await tx.select().from(assets).where(eq(assets.id, asset.id)).for('update');
      await tx.insert(assetVersions).values({ ...values, version: 2 });
      await tx.update(assets).set({ currentVersion: 2 }).where(eq(assets.id, asset.id));
    });
    const deleting = deleteAsset(ctx, asset.id);
    await replacing.blocksSomebody();
    await replacing.commit();
    await deleting;
    expect(await usedBytes(ctx)).toBe(0);
  });

  it('leaves no small picture behind that was made at the same moment', async () => {
    const { ctx } = await createOwner(db);
    const { asset, version } = await uploadAsset(
      ctx,
      { bytes: await png('#223344'), filename: 'a.png' },
      {},
    );
    const storage = getStorage();
    const get = storage.get.bind(storage);
    // The original is read, and then somebody deletes the asset
    vi.spyOn(storage, 'get').mockImplementation(async (key) => {
      const found = await get(key);
      if (key === version.storageKey) {
        await deleteAsset(ctx, asset.id);
        await deleteFilesOf(db, ctx.orgId);
      }
      return found;
    });
    try {
      await expect(readAssetThumbnail(ctx, asset.id)).rejects.toMatchObject({ status: 404 });
    } finally {
      vi.restoreAllMocks();
    }
    expect(await filesLeft(ctx, [version])).toEqual([]);
  });

  it('cannot be asked for twice, and nothing of it can be read or changed any more', async () => {
    const { ctx } = await createOwner(db);
    const { asset } = await uploadAsset(ctx, { bytes: minimalGlb(), filename: 'a.glb' }, {});
    await deleteAsset(ctx, asset.id);
    for (const again of [
      () => deleteAsset(ctx, asset.id),
      () => readAssetFile(ctx, asset.id),
      () => readAssetFile(ctx, asset.id, 1),
      () => updateAssetMeta(ctx, asset.id, { name: 'b' }),
    ])
      await expect(again()).rejects.toMatchObject({ status: 404 });
  });
});
