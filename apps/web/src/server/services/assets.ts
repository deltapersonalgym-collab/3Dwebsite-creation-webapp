import { createHash } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { inspectFile, type Inspected } from '@/lib/files/inspect';
import { FileRefused } from '@/lib/files/refused';
import { enforceLimit } from '../billing/usage';
import { getConfig } from '../config';
import {
  assetRights,
  assets,
  assetVersions,
  sites,
  type Asset,
  type AssetVersion,
} from '../db/schema';
import type { Tx } from '../db/tenant';
import { notFound } from '../errors';
import { fileError, refusal } from '../i18n-errors';
import { canMakeVariants, makeThumbnail, thumbnailKey, THUMBNAIL_TYPE } from '../publish/images';
import { getStorage } from '../storage';
import { filesOfVersion } from '../storage/asset-files';
import { deleteFilesLater } from '../storage/deletion';
import { usageOf, type AssetUsage } from './asset-usage';
import { recordAudit } from './audit';
import { activeSite, holdOrg, inOrg, requirePermission, type OrgContext } from './context';
import { safeFilename } from './media';

export const RIGHTS_LABELS: Record<(typeof assetRights.enumValues)[number], string> = {
  owned: '自社所有',
  licensed: '許諾済み',
  generic: '汎用素材（イメージ表示）',
  unknown: '権利未確認',
};

export const AssetMetaInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  rights: z.enum(assetRights.enumValues).optional(),
  source: z.string().trim().max(500).nullable().optional(),
  credit: z.string().trim().max(200).nullable().optional(),
  usageTerms: z.string().trim().max(2000).nullable().optional(),
  siteId: z.uuid().nullable().optional(),
});

export interface UploadFile {
  bytes: Buffer;
  filename: string;
}

const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

function inspect(file: UploadFile) {
  let found: Inspected;
  try {
    found = inspectFile(file.bytes, getConfig().UPLOAD_MAX_BYTES);
  } catch (e) {
    throw e instanceof FileRefused ? fileError(e) : e;
  }
  return { ...found, sha256: createHash('sha256').update(file.bytes).digest('hex') };
}

function assetOf(tx: Tx, ctx: OrgContext, assetId: string) {
  if (!isUuid(assetId)) throw notFound('素材');
  return tx
    .select()
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.orgId, ctx.orgId), isNull(assets.deletedAt)));
}

async function loadAsset(tx: Tx, ctx: OrgContext, assetId: string): Promise<Asset> {
  const [asset] = await assetOf(tx, ctx, assetId);
  if (!asset) throw notFound('素材');
  return asset;
}

/** The asset whose versions are about to change, locked until the transaction ends */
async function lockAsset(tx: Tx, ctx: OrgContext, assetId: string): Promise<Asset> {
  const [asset] = await assetOf(tx, ctx, assetId).for('update');
  if (!asset) throw notFound('素材');
  return asset;
}

/** 新しい素材を登録する。ストレージへの保存はDB確定前に行い、失敗時はDBに残さない。 */
export async function uploadAsset(ctx: OrgContext, file: UploadFile, metaRaw: unknown) {
  requirePermission(ctx, 'asset.upload');
  const meta = AssetMetaInput.parse(metaRaw);
  const { media, details, sha256 } = inspect(file);
  return inOrg(ctx, async (tx) => {
    await enforceLimit(tx, ctx.orgId, 'storageMb', file.bytes.length);
    if (meta.siteId) await activeSite(tx, ctx, meta.siteId);
    const [asset] = await tx
      .insert(assets)
      .values({
        orgId: ctx.orgId,
        siteId: meta.siteId ?? null,
        kind: media.kind,
        name: meta.name ?? file.filename.slice(0, 120),
        rights: meta.rights ?? 'unknown',
        source: meta.source ?? null,
        credit: meta.credit ?? null,
        usageTerms: meta.usageTerms ?? null,
        createdBy: ctx.userId,
      })
      .returning();
    const storageKey = `org/${ctx.orgId}/assets/${asset!.id}/v1/${safeFilename(file.filename, media.extension)}`;
    await getStorage().put(storageKey, file.bytes, media.contentType);
    const [version] = await tx
      .insert(assetVersions)
      .values({
        assetId: asset!.id,
        orgId: ctx.orgId,
        version: 1,
        storageKey,
        contentType: media.contentType,
        size: file.bytes.length,
        sha256,
        originalFilename: file.filename.slice(0, 255),
        width: media.width ?? null,
        height: media.height ?? null,
        details,
        createdBy: ctx.userId,
      })
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'asset.upload',
      targetType: 'asset',
      targetId: asset!.id,
      data: { kind: media.kind, size: file.bytes.length },
    });
    return { asset: asset!, version: version! };
  });
}

/** 差し替え：新しい版を追加し、最新版を進める。版を固定していない参照は新しい版を使う。 */
export async function replaceAsset(ctx: OrgContext, assetId: string, file: UploadFile) {
  requirePermission(ctx, 'asset.upload');
  const { media, details, sha256 } = inspect(file);
  return inOrg(ctx, async (tx) => {
    await holdOrg(tx, ctx.orgId);
    await loadAsset(tx, ctx, assetId);
    await enforceLimit(tx, ctx.orgId, 'storageMb', file.bytes.length);
    // Once more: somebody may have deleted it in the meantime, and its new version would count without anybody seeing it
    const asset = await lockAsset(tx, ctx, assetId);
    if (media.kind !== asset.kind) throw refusal(400, 'asset_kind_mismatch');
    const next = asset.currentVersion + 1;
    const storageKey = `org/${ctx.orgId}/assets/${asset.id}/v${next}/${safeFilename(file.filename, media.extension)}`;
    await getStorage().put(storageKey, file.bytes, media.contentType);
    const [version] = await tx
      .insert(assetVersions)
      .values({
        assetId: asset.id,
        orgId: ctx.orgId,
        version: next,
        storageKey,
        contentType: media.contentType,
        size: file.bytes.length,
        sha256,
        originalFilename: file.filename.slice(0, 255),
        width: media.width ?? null,
        height: media.height ?? null,
        details,
        createdBy: ctx.userId,
      })
      .returning();
    const [updated] = await tx
      .update(assets)
      .set({ currentVersion: next, updatedAt: new Date() })
      .where(eq(assets.id, asset.id))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'asset.replace',
      targetType: 'asset',
      targetId: asset.id,
      data: { version: next },
    });
    return { asset: updated!, version: version! };
  });
}

export async function updateAssetMeta(ctx: OrgContext, assetId: string, raw: unknown) {
  requirePermission(ctx, 'asset.upload');
  const meta = AssetMetaInput.parse(raw);
  return inOrg(ctx, async (tx) => {
    await holdOrg(tx, ctx.orgId);
    await lockAsset(tx, ctx, assetId);
    // サイトの指定は、この組織のサイトだけ（外部キーは行レベルセキュリティを通らないため、ここで確かめる）
    if (meta.siteId) await activeSite(tx, ctx, meta.siteId);
    const [updated] = await tx
      .update(assets)
      .set({ ...meta, updatedAt: new Date() })
      .where(and(eq(assets.id, assetId), eq(assets.orgId, ctx.orgId)))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'asset.update',
      targetType: 'asset',
      targetId: assetId,
      data: meta,
    });
    return updated!;
  });
}

/** The newest assets that a list shows */
export const LIST_LIMIT = 500;

export async function listAssets(
  ctx: OrgContext,
  opts: { siteId?: string; kind?: Asset['kind'] } = {},
) {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    const rows = await tx
      .select({ asset: assets, version: assetVersions })
      .from(assets)
      .innerJoin(
        assetVersions,
        and(eq(assetVersions.assetId, assets.id), eq(assetVersions.version, assets.currentVersion)),
      )
      .where(
        and(
          eq(assets.orgId, ctx.orgId),
          isNull(assets.deletedAt),
          opts.kind ? eq(assets.kind, opts.kind) : undefined,
          opts.siteId && isUuid(opts.siteId) ? eq(assets.siteId, opts.siteId) : undefined,
        ),
      )
      .orderBy(desc(assets.createdAt))
      .limit(LIST_LIMIT);
    return rows;
  });
}

/** The versions that have a file, the newest first */
const keptVersions = (tx: Tx, asset: Asset) =>
  tx
    .select()
    .from(assetVersions)
    .where(
      and(
        eq(assetVersions.assetId, asset.id),
        eq(assetVersions.orgId, asset.orgId),
        isNull(assetVersions.deletedAt),
      ),
    )
    .orderBy(desc(assetVersions.version));

export async function getAsset(ctx: OrgContext, assetId: string) {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    const asset = await loadAsset(tx, ctx, assetId);
    const kept = await keptVersions(tx, asset);
    const usage = await usageOf(tx, ctx.orgId, asset.id);
    const versions = kept.map((v) => ({
      ...v,
      /** A site or a form is fixed to it, so it cannot be deleted by itself */
      held: usage.some((use) => holds(use, v.version)),
    }));
    return { asset, versions, usage };
  });
}

/** Whether this use would lose its file with the version. A draft that nobody can read may need any of them */
const holds = (use: AssetUsage, version: number) =>
  use.version === undefined ? !use.followsLatest : use.version === version;

/**
 * An asset that is about to lose files. What can refer to it stands still until the transaction ends: drafts change
 * under the lock of their site, versions under the lock of the asset.
 */
async function lockForDeletion(tx: Tx, ctx: OrgContext, assetId: string): Promise<Asset> {
  await holdOrg(tx, ctx.orgId);
  // In one order, so that two deletions never wait for each other. Not together with the drafts: a statement that has
  // waited for somebody's edit would go on without the draft that this edit has made
  await tx
    .select({ id: sites.id })
    .from(sites)
    .where(eq(sites.orgId, ctx.orgId))
    .orderBy(asc(sites.id))
    .for('share');
  return lockAsset(tx, ctx, assetId);
}

/**
 * The versions stop counting as used storage, and their files go. The rows stay, because approvals look at them.
 * Published pages have copies of their own.
 */
async function dropVersions(tx: Tx, versions: AssetVersion[], at: Date) {
  await tx
    .update(assetVersions)
    .set({ deletedAt: at })
    .where(
      inArray(
        assetVersions.id,
        versions.map((v) => v.id),
      ),
    );
  await deleteFilesLater(
    tx,
    versions.flatMap((v) => filesOfVersion(v.storageKey)),
  );
}

/** Refuses because of one use, and names it. All of them are in the details */
function inUse({ siteName: site, form, archived }: AssetUsage, usage: AssetUsage[]) {
  if (archived) return refusal(409, 'asset_in_archive', { site }, { usage });
  return form === undefined
    ? refusal(409, 'asset_in_use', { site }, { usage })
    : refusal(409, 'asset_in_form', { site, form }, { usage });
}

/**
 * 利用中の素材は削除しない（下書きが壊れ、次の公開ができなくなるため）。
 * @param givenUp The archived sites that lose it, as the person was told. A site is never deleted for good, so without
 *   this way out they would hold the files forever
 */
export async function deleteAsset(ctx: OrgContext, assetId: string, givenUp: string[] = []) {
  requirePermission(ctx, 'asset.upload');
  return inOrg(ctx, async (tx) => {
    const asset = await lockForDeletion(tx, ctx, assetId);
    // Active sites come first
    const usage = await usageOf(tx, ctx.orgId, asset.id);
    const holding = usage.find((use) => !use.archived || !givenUp.includes(use.siteId));
    if (holding) throw inUse(holding, usage);
    const now = new Date();
    await tx.update(assets).set({ deletedAt: now }).where(eq(assets.id, asset.id));
    await dropVersions(tx, await keptVersions(tx, asset), now);
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'asset.delete',
      targetType: 'asset',
      targetId: asset.id,
      // Why a site lacks it that comes back
      data: usage.length > 0 ? { archivedSites: [...new Set(usage.map((u) => u.siteId))] } : {},
    });
  });
}

/**
 * Every replacement adds a version that counts as used storage. This takes earlier ones away for good, all of these or
 * none: a version that a site or a form is fixed to stays, on an archived site too.
 */
export async function deleteVersions(ctx: OrgContext, assetId: string, raw: unknown) {
  requirePermission(ctx, 'asset.upload');
  const wanted = z.array(z.int().positive()).min(1).max(1000).parse(raw);
  await inOrg(ctx, async (tx) => {
    const asset = await lockForDeletion(tx, ctx, assetId);
    if (wanted.includes(asset.currentVersion)) throw refusal(409, 'asset_version_current');
    const going = (await keptVersions(tx, asset)).filter((v) => wanted.includes(v.version));
    if (going.length === 0) throw notFound('素材の版');
    const usage = await usageOf(tx, ctx.orgId, asset.id);
    for (const { version } of going) {
      const held = usage.filter((use) => holds(use, version));
      if (held[0]) {
        const params = { site: held[0].siteName, version };
        throw refusal(409, 'asset_version_in_use', params, { usage: held });
      }
    }
    await dropVersions(tx, going, new Date());
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'asset.version_delete',
      targetType: 'asset',
      targetId: asset.id,
      data: { versions: going.map((v) => v.version) },
    });
  });
  return getAsset(ctx, assetId);
}

/** 素材ファイルを取得する（管理画面のプレビュー用。公開配信は M05 の公開版から行う）。 */
export async function readAssetFile(ctx: OrgContext, assetId: string, version?: number) {
  const v = await loadVersion(ctx, assetId, version);
  const obj = await getStorage().get(v.storageKey);
  if (!obj) throw notFound('素材ファイル');
  return { version: v, body: obj.body };
}

/**
 * The small picture that lists and pickers show. It is made on the first request and kept next to the
 * original. Null when the format has no small version (SVG, animations): show the original then.
 */
export async function readAssetThumbnail(
  ctx: OrgContext,
  assetId: string,
  version?: number,
): Promise<{ version: AssetVersion; body: Buffer; contentType: string } | null> {
  const v = await loadVersion(ctx, assetId, version);
  if (!canMakeVariants(v.contentType)) return null;
  const storage = getStorage();
  const key = thumbnailKey(v.storageKey);
  const kept = await storage.get(key);
  if (kept) return { version: v, body: Buffer.from(kept.body), contentType: THUMBNAIL_TYPE };
  const original = await storage.get(v.storageKey);
  if (!original) throw notFound('素材ファイル');
  const body = await makeThumbnail(Buffer.from(original.body));
  if (!body) return null;
  await storage.put(key, body, THUMBNAIL_TYPE);
  // Its files may have been deleted since the original was read. This one would stay for good
  await loadVersion(ctx, assetId, v.version).catch(async (err: unknown) => {
    await storage.delete(key);
    throw err;
  });
  return { version: v, body, contentType: THUMBNAIL_TYPE };
}

async function loadVersion(
  ctx: OrgContext,
  assetId: string,
  version: number | undefined,
): Promise<AssetVersion> {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    const asset = await loadAsset(tx, ctx, assetId);
    const [row] = await tx
      .select()
      .from(assetVersions)
      .where(
        and(
          eq(assetVersions.assetId, asset.id),
          eq(assetVersions.version, version ?? asset.currentVersion),
          isNull(assetVersions.deletedAt),
        ),
      );
    if (!row) throw notFound('素材の版');
    return row;
  });
}

export async function assetsByIds(ctx: OrgContext, ids: string[]) {
  const valid = ids.filter(isUuid);
  if (valid.length === 0) return [];
  return inOrg(ctx, (tx) =>
    tx
      .select()
      .from(assets)
      .where(and(eq(assets.orgId, ctx.orgId), inArray(assets.id, valid))),
  );
}
