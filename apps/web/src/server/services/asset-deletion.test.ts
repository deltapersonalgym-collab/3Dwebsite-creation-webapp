import { and, asc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { testDb } from '../../../test/db';
import { deleteFilesOf } from '../../../test/deleted-files';
import { createOwner, minimalGlb, PNG_1x1 } from '../../../test/factories';
import { inAnotherTransaction } from '../../../test/parallel';
import { editFixtureDoc } from '../ai/fixtures';
import { usageCounts } from '../billing/usage';
import { assets, assetVersions, siteFormSettings, siteRevisions, sites } from '../db/schema';
import { localizeError } from '../i18n-errors';
import { getStorage } from '../storage';
import { cleanKey, textureKey } from '../publish/images';
import { filesOfVersion } from '../storage/asset-files';
import {
  deleteAsset,
  deleteVersions,
  getAsset,
  readAssetFile,
  readAssetThumbnail,
  replaceAsset,
  updateAssetMeta,
  uploadAsset,
} from './assets';
import { listAuditEvents } from './audit-log';
import { inOrg, type OrgContext } from './context';
import { getFormSettings, refreshFormDocument, updateFormSettings } from './forms';
import { checkDraftForPublish } from './publications';
import { createShare, findShare, readSharedAsset } from './shares';
import { applyEdit, createSite, getDraft, updateSite } from './sites';

const { db, close } = testDb();
afterAll(close);

/** The form of the fixture that sends a document */
const FORM = 'sec_form000001';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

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

/**
 * A picture that was replaced once. Lists have shown both versions, so each has its small picture too, and pages and
 * shared drafts have left their copies.
 */
async function replacedPicture(ctx: OrgContext) {
  const { asset } = await uploadAsset(
    ctx,
    { bytes: await png('#336699'), filename: 'a.png' },
    { rights: 'owned' },
  );
  await replaceAsset(ctx, asset.id, { bytes: await png('#996633'), filename: 'b.png' });
  for (const v of [1, 2]) await readAssetThumbnail(ctx, asset.id, v);
  for (const v of await versionsOf(ctx, asset.id))
    for (const copy of [cleanKey, textureKey])
      await getStorage().put(copy(v.storageKey), PNG_1x1, 'image/png');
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
    expect(await filesLeft(ctx, versions)).toHaveLength(8);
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

const upload = async (ctx: OrgContext, bytes: Buffer, filename: string) =>
  (await uploadAsset(ctx, { bytes, filename }, { rights: 'owned' })).asset.id;

const newSite = async (ctx: OrgContext, name: string) =>
  (await createSite(ctx, { name, document: editFixtureDoc() })).site.id;

/** The logo of the site, always in its latest version or in a certain one */
async function setLogo(ctx: OrgContext, siteId: string, assetId: string, version?: number) {
  const logo = { assetId, ...(version && { version }) };
  await applyEdit(ctx, siteId, {
    baseRevisionId: (await getDraft(ctx, siteId)).revision.id,
    ops: [
      { op: 'update_theme', changes: {}, unset: ['logo'] },
      { op: 'update_theme', changes: { logo } },
    ],
  });
}

/** Somebody gives the site this logo, and is not done yet */
async function editElsewhere(
  ctx: OrgContext,
  siteId: string,
  logo: { assetId: string; version?: number },
) {
  const { document, revision } = await getDraft(ctx, siteId);
  return inAnotherTransaction(db, async (tx) => {
    await tx.select().from(sites).where(eq(sites.id, siteId)).for('update');
    const [next] = await tx
      .insert(siteRevisions)
      .values({
        siteId,
        orgId: ctx.orgId,
        number: revision.number + 1,
        schemaVersion: document.schemaVersion,
        document: { ...document, theme: { ...document.theme, logo } },
        source: 'manual',
        summary: '-',
      })
      .returning();
    await tx.update(sites).set({ draftRevisionId: next!.id }).where(eq(sites.id, siteId));
  });
}

/** The draft comes from a newer version of the product */
async function makeUnreadable(ctx: OrgContext, siteId: string) {
  const { revision } = await getDraft(ctx, siteId);
  await inOrg(ctx, async (tx) => {
    const [rev] = await tx.select().from(siteRevisions).where(eq(siteRevisions.id, revision.id));
    await tx
      .update(siteRevisions)
      .set({ document: { ...rev!.document, schemaVersion: 99 as never } })
      .where(eq(siteRevisions.id, revision.id));
  });
}

const sendDocument = (ctx: OrgContext, siteId: string, assetId: string) =>
  updateFormSettings(ctx, siteId, { documents: { [FORM]: assetId } });

const archive = (ctx: OrgContext, siteId: string, archived = true) =>
  updateSite(ctx, siteId, { archived });

const refusal = (deleting: Promise<unknown>) =>
  deleting.then(
    () => null,
    (e: { status: number; code: string; message: string; details: Record<string, unknown> }) => e,
  );

describe('a document that a form sends', () => {
  it('is in use, and the answer names the site and the form', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'Kiln');
    const [catalog, other] = [
      await upload(ctx, PDF, 'catalog.pdf'),
      await upload(ctx, PDF, 'other.pdf'),
    ];
    await sendDocument(ctx, siteId, catalog);
    const use = {
      siteId,
      siteName: 'Kiln',
      archived: false,
      pageTitle: '資料請求',
      sectionId: FORM,
      location: 'フォームで送る資料',
      form: '資料請求',
      version: 1,
      followsLatest: false,
    };
    expect((await getAsset(ctx, catalog)).usage).toMatchObject([use]);
    const e = (await refusal(deleteAsset(ctx, catalog)))!;
    expect(e).toMatchObject({ status: 409, code: 'asset_in_form', details: { usage: [use] } });
    expect(e.message).toContain('「Kiln」のフォーム「資料請求」');
    for (const locale of ['en', 'ko'] as const)
      expect(localizeError(locale, e.code, e.message, e.details)).toMatch(/“Kiln”.*“資料請求”/);

    await sendDocument(ctx, siteId, other);
    await deleteAsset(ctx, catalog);
    expect((await getAsset(ctx, other)).usage).toHaveLength(1);
  });

  it('is in use too when a form takes it at the same moment', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'Kiln');
    const catalog = await upload(ctx, PDF, 'catalog.pdf');
    const saving = await inAnotherTransaction(db, async (tx) => {
      await tx.select().from(sites).where(eq(sites.id, siteId)).for('update');
      await tx.insert(siteFormSettings).values({
        siteId,
        orgId: ctx.orgId,
        documents: { [FORM]: { assetId: catalog, version: 1 } },
      });
    });
    const deleting = refusal(deleteAsset(ctx, catalog));
    await saving.blocksSomebody();
    await saving.commit();
    expect(await deleting).toMatchObject({ code: 'asset_in_form' });
  });

  it('is free once its form is gone. If the form comes back, it says that its document is missing', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'Kiln');
    const catalog = await upload(ctx, PDF, 'catalog.pdf');
    await sendDocument(ctx, siteId, catalog);
    const { document, revision } = await getDraft(ctx, siteId);
    const page = document.pages.find((p) => p.sections.some((s) => s.id === FORM))!;
    const purpose = (to: string, baseRevisionId: string) =>
      applyEdit(ctx, siteId, {
        baseRevisionId,
        ops: [
          {
            op: 'update_section',
            pageId: page.id,
            sectionId: FORM,
            changes: { props: { purpose: to } },
          },
        ],
      });
    const without = await purpose('inquiry', revision.id);
    expect((await getAsset(ctx, catalog)).usage).toEqual([]);
    await deleteAsset(ctx, catalog);
    await purpose('document_request', without.revision.id);
    expect((await getFormSettings(ctx, siteId)).documents).toMatchObject([
      { sectionId: FORM, assetId: catalog, missing: true },
    ]);
  });
});

describe('an asset of an archived site', () => {
  it('is not said to be unused, and is deleted only by somebody who knows about the site', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'Spring fair');
    const logo = await upload(ctx, PNG_1x1, 'logo.png');
    await setLogo(ctx, siteId, logo);
    await archive(ctx, siteId);
    expect((await getAsset(ctx, logo)).usage).toMatchObject([
      { siteId, siteName: 'Spring fair', archived: true, location: 'ロゴ' },
    ]);
    const e = (await refusal(deleteAsset(ctx, logo)))!;
    expect(e).toMatchObject({ status: 409, code: 'asset_in_archive' });
    expect(e.message).toContain('アーカイブしたサイト「Spring fair」');
    for (const locale of ['en', 'ko'] as const)
      expect(localizeError(locale, e.code, e.message, e.details)).toContain('“Spring fair”');
    expect((await readAssetFile(ctx, logo)).body.equals(PNG_1x1)).toBe(true);

    await deleteAsset(ctx, logo, [siteId]);
    await expect(readAssetFile(ctx, logo)).rejects.toMatchObject({ status: 404 });
    expect(await usedBytes(ctx)).toBe(0);
    // Whoever restores the site can find out where the logo went
    const { events } = await listAuditEvents(ctx, {});
    expect(events.find((e) => e.action === 'asset.delete')).toMatchObject({
      targetId: logo,
      data: { archivedSites: [siteId] },
    });
  });

  it('stays when the person was told about another archived site only', async () => {
    const { ctx } = await createOwner(db);
    const [told, later] = [await newSite(ctx, 'Spring fair'), await newSite(ctx, 'Kiln')];
    const logo = await upload(ctx, PNG_1x1, 'logo.png');
    for (const siteId of [told, later]) {
      await setLogo(ctx, siteId, logo);
      await archive(ctx, siteId);
    }
    const e = (await refusal(deleteAsset(ctx, logo, [told])))!;
    expect(e.code).toBe('asset_in_archive');
    expect(e.message).toContain('「Kiln」');
    expect(e.details.usage).toHaveLength(2);
    expect((await readAssetFile(ctx, logo)).body.equals(PNG_1x1)).toBe(true);
    await deleteAsset(ctx, logo, [told, later]);
    await expect(readAssetFile(ctx, logo)).rejects.toMatchObject({ status: 404 });
  });

  it('counts for its form too', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'Spring fair');
    const catalog = await upload(ctx, PDF, 'catalog.pdf');
    await sendDocument(ctx, siteId, catalog);
    await archive(ctx, siteId);
    expect(await refusal(deleteAsset(ctx, catalog))).toMatchObject({ code: 'asset_in_archive' });
  });

  it('stays in any case while another site uses it', async () => {
    const { ctx } = await createOwner(db);
    const [resting, open] = [await newSite(ctx, 'Spring fair'), await newSite(ctx, 'Kiln')];
    const logo = await upload(ctx, PNG_1x1, 'logo.png');
    for (const siteId of [resting, open]) await setLogo(ctx, siteId, logo);
    await archive(ctx, resting);
    for (const givenUp of [[], [resting, open]]) {
      const e = (await refusal(deleteAsset(ctx, logo, givenUp)))!;
      expect(e.code).toBe('asset_in_use');
      expect(e.message).toContain('「Kiln」');
      expect(e.details.usage).toHaveLength(2);
    }
  });
});

describe('a draft', () => {
  it('that takes the asset at the same moment is seen', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'Kiln');
    const logo = await upload(ctx, PNG_1x1, 'logo.png');
    const editing = await editElsewhere(ctx, siteId, { assetId: logo });
    const deleting = refusal(deleteAsset(ctx, logo));
    await editing.blocksSomebody();
    await editing.commit();
    expect(await deleting).toMatchObject({ code: 'asset_in_use' });
  });

  it('that cannot be read counts, because nobody knows what it uses', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'From tomorrow');
    const logo = await upload(ctx, PNG_1x1, 'logo.png');
    const unused = await upload(ctx, PNG_1x1, 'unused.png');
    await setLogo(ctx, siteId, logo);
    await makeUnreadable(ctx, siteId);
    expect((await getAsset(ctx, logo)).usage).toMatchObject([
      { siteName: 'From tomorrow', location: '下書き', followsLatest: false },
    ]);
    expect(await refusal(deleteAsset(ctx, logo))).toMatchObject({ code: 'asset_in_use' });
    // It does not even mention this one
    await deleteAsset(ctx, unused);
  });
});

describe('earlier versions', () => {
  /** A picture in three versions of different sizes, none of them used anywhere */
  async function pictureInThree(ctx: OrgContext) {
    const id = await replacedPicture(ctx);
    await replaceAsset(ctx, id, { bytes: PNG_1x1, filename: 'c.png' });
    return id;
  }
  const kept = async (ctx: OrgContext, id: string) =>
    (await getAsset(ctx, id)).versions.map((v) => v.version);

  it('can be deleted one by one, and that frees their space', async () => {
    const { ctx } = await createOwner(db);
    const id = await pictureInThree(ctx);
    const [first, second, third] = await versionsOf(ctx, id);
    await deleteVersions(ctx, id, [1]);
    expect(await kept(ctx, id)).toEqual([3, 2]);
    expect(await usedBytes(ctx)).toBe(second!.size + third!.size);
    expect(await filesLeft(ctx, [first!])).toEqual([]);
    expect(await filesLeft(ctx, [second!])).toEqual(filesOfVersion(second!.storageKey));
    for (const read of [readAssetFile, readAssetThumbnail])
      await expect(read(ctx, id, 1)).rejects.toMatchObject({ status: 404 });
    expect((await readAssetFile(ctx, id)).version.version).toBe(3);
    // Approvals look at who made a version and when
    expect((await versionsOf(ctx, id))[0]).toMatchObject({
      version: 1,
      createdBy: ctx.userId,
      deletedAt: expect.any(Date),
    });
    const { events } = await listAuditEvents(ctx, {});
    expect(events[0]).toMatchObject({
      action: 'asset.version_delete',
      label: '素材の以前の版を削除',
      targetId: id,
      data: { versions: [1] },
    });
  });

  it('can be deleted together. The next one gets a number of its own', async () => {
    const { ctx } = await createOwner(db);
    const id = await pictureInThree(ctx);
    await deleteVersions(ctx, id, [1, 2]);
    expect(await kept(ctx, id)).toEqual([3]);
    expect(await usedBytes(ctx)).toBe(PNG_1x1.length);
    const { version } = await replaceAsset(ctx, id, { bytes: PNG_1x1, filename: 'd.png' });
    expect(version.version).toBe(4);
  });

  it('stay when the latest one is among them, for that is what the sites show', async () => {
    const { ctx } = await createOwner(db);
    const id = await pictureInThree(ctx);
    for (const versions of [[3], [1, 3]])
      expect(await refusal(deleteVersions(ctx, id, versions))).toMatchObject({
        status: 409,
        code: 'asset_version_current',
      });
    expect(await kept(ctx, id)).toEqual([3, 2, 1]);
  });

  it.each(['open', 'archived'] as const)(
    'stay while a site is fixed to them (%s), and the answer names the site and the version',
    async (state) => {
      const { ctx } = await createOwner(db);
      const siteId = await newSite(ctx, 'Kiln');
      const id = await pictureInThree(ctx);
      await setLogo(ctx, siteId, id, 1);
      if (state === 'archived') await archive(ctx, siteId);
      const e = (await refusal(deleteVersions(ctx, id, [2, 1])))!;
      expect(e).toMatchObject({
        status: 409,
        code: 'asset_version_in_use',
        details: { version: 1, usage: [{ siteId, version: 1 }] },
      });
      expect(e.message).toContain('「Kiln」が版1に固定');
      expect(localizeError('en', e.code, e.message, e.details)).toMatch(/“Kiln”.*version 1/);
      expect(localizeError('ko', e.code, e.message, e.details)).toMatch(/“Kiln”.*버전 1/);
      // All or nothing: the person has to look again
      expect(await kept(ctx, id)).toEqual([3, 2, 1]);

      await deleteVersions(ctx, id, [2]);
      expect(await kept(ctx, id)).toEqual([3, 1]);
    },
  );

  it('stay while a form sends them, and go once it sends the latest one', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'Kiln');
    const catalog = await upload(ctx, PDF, 'catalog.pdf');
    await sendDocument(ctx, siteId, catalog);
    await replaceAsset(ctx, catalog, { bytes: PDF, filename: 'catalog-2.pdf' });
    expect(await refusal(deleteVersions(ctx, catalog, [1]))).toMatchObject({
      code: 'asset_version_in_use',
      details: { site: 'Kiln', version: 1 },
    });
    await refreshFormDocument(ctx, siteId, FORM);
    await deleteVersions(ctx, catalog, [1]);
    expect((await getFormSettings(ctx, siteId)).documents).toMatchObject([
      { assetId: catalog, version: 2, missing: false },
    ]);
  });

  it('stay while a draft that nobody can read may need them', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'From tomorrow');
    const id = await pictureInThree(ctx);
    await setLogo(ctx, siteId, id);
    await deleteVersions(ctx, id, [1]);
    await makeUnreadable(ctx, siteId);
    expect(await refusal(deleteVersions(ctx, id, [2]))).toMatchObject({
      code: 'asset_version_in_use',
      details: { site: 'From tomorrow', version: 2 },
    });
  });

  it('are seen as used when a draft is fixed to them at the same moment', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'Kiln');
    const id = await pictureInThree(ctx);
    const editing = await editElsewhere(ctx, siteId, { assetId: id, version: 1 });
    const deleting = refusal(deleteVersions(ctx, id, [1]));
    await editing.blocksSomebody();
    await editing.commit();
    expect(await deleting).toMatchObject({ code: 'asset_version_in_use' });
  });

  it('are found nowhere any more, and what was fixed to them says so', async () => {
    const { ctx } = await createOwner(db);
    const siteId = await newSite(ctx, 'Kiln');
    const id = await pictureInThree(ctx);
    await setLogo(ctx, siteId, id, 1);
    // It shows this state of the site for good
    const { url } = await createShare(ctx, siteId, { label: 'Press', emails: ['a@example.com'] });
    const share = (await findShare(db, url.split('/').at(-1)!))!;
    const missing = async () =>
      (await checkDraftForPublish(ctx, siteId)).checks.flatMap((c) =>
        c.code.startsWith('asset_') ? c.code : [],
      );
    expect(await missing()).toEqual([]);
    expect((await readSharedAsset(db, share, id, 1)).version.version).toBe(1);

    await setLogo(ctx, siteId, id);
    await deleteVersions(ctx, id, [1]);
    expect(await missing()).toEqual([]);
    await expect(readSharedAsset(db, share, id, 1)).rejects.toMatchObject({ status: 404 });
    await setLogo(ctx, siteId, id, 1);
    expect(await missing()).toEqual(['asset_version_missing']);
    await expect(
      createSite(ctx, { name: 'Copy', document: (await getDraft(ctx, siteId)).document }),
    ).rejects.toMatchObject({ code: 'asset_missing' });
  });

  it('are only for people who may delete the asset, and only of their organization', async () => {
    const { ctx } = await createOwner(db);
    const { ctx: other } = await createOwner(db);
    const id = await pictureInThree(ctx);
    await expect(deleteVersions(other, id, [1])).rejects.toMatchObject({ status: 404 });
    await expect(deleteVersions({ ...ctx, role: 'viewer' }, id, [1])).rejects.toMatchObject({
      status: 403,
    });
    expect(await kept(ctx, id)).toEqual([3, 2, 1]);
  });

  it('that are gone already do not stand in the way of the others', async () => {
    const { ctx } = await createOwner(db);
    const id = await pictureInThree(ctx);
    await deleteVersions(ctx, id, [1]);
    await expect(deleteVersions(ctx, id, [1])).rejects.toMatchObject({ status: 404 });
    await expect(deleteVersions(ctx, id, [9])).rejects.toMatchObject({ status: 404 });
    await deleteVersions(ctx, id, [1, 2]);
    expect(await kept(ctx, id)).toEqual([3]);
  });
});
