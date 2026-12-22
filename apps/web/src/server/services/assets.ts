import { collectAssetRefs, migrateDocument, type AssetUse } from '@mirai/site-schema';
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { enforceLimit } from '../billing/usage';
import { getConfig } from '../config';
import {
  assetRights,
  assets,
  assetVersions,
  siteRevisions,
  sites,
  type Asset,
  type AssetVersion,
  type AssetVersionDetails,
} from '../db/schema';
import type { Tx } from '../db/tenant';
import { AppError, badRequest, conflict, notFound } from '../errors';
import { canMakeVariants, makeThumbnail, thumbnailKey, THUMBNAIL_TYPE } from '../publish/images';
import { getStorage } from '../storage';
import { recordAudit } from './audit';
import { inOrg, requirePermission, type OrgContext } from './context';
import { inspectGlb } from './glb';
import { detectMedia, safeFilename } from './media';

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
  const max = getConfig().UPLOAD_MAX_BYTES;
  if (file.bytes.length === 0) throw badRequest('空のファイルです');
  if (file.bytes.length > max)
    throw new AppError(
      413,
      'too_large',
      `ファイルが大きすぎます（上限 ${Math.floor(max / 1024 / 1024)}MB）`,
    );
  const media = detectMedia(file.bytes);
  if (!media)
    throw badRequest(
      '対応していない、または安全でない形式のファイルです（PNG・JPEG・WebP・AVIF・GIF・SVG・GLB・MP4・PDF・WOFF2 に対応）',
    );
  const details: AssetVersionDetails | null =
    media.kind === 'model' ? { model: inspectGlb(file.bytes) } : null;
  return { media, details, sha256: createHash('sha256').update(file.bytes).digest('hex') };
}

async function loadAsset(tx: Tx, ctx: OrgContext, assetId: string): Promise<Asset> {
  if (!isUuid(assetId)) throw notFound('素材');
  const [asset] = await tx
    .select()
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.orgId, ctx.orgId), isNull(assets.deletedAt)));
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
    if (meta.siteId) {
      const [s] = await tx
        .select({ id: sites.id })
        .from(sites)
        .where(and(eq(sites.id, meta.siteId), eq(sites.orgId, ctx.orgId)));
      if (!s) throw notFound('サイト');
    }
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
    const asset = await loadAsset(tx, ctx, assetId);
    await enforceLimit(tx, ctx.orgId, 'storageMb', file.bytes.length);
    const [locked] = await tx.select().from(assets).where(eq(assets.id, asset.id)).for('update');
    if (media.kind !== locked!.kind)
      throw badRequest(`同じ種類のファイルで差し替えてください（現在: ${locked!.kind}）`);
    const next = locked!.currentVersion + 1;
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
    await loadAsset(tx, ctx, assetId);
    // サイトの指定は、この組織のサイトだけ（外部キーは行レベルセキュリティを通らないため、ここで確かめる）
    if (meta.siteId) {
      const [s] = await tx
        .select({ id: sites.id })
        .from(sites)
        .where(and(eq(sites.id, meta.siteId), eq(sites.orgId, ctx.orgId)));
      if (!s) throw notFound('サイト');
    }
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

export interface AssetUsage extends AssetUse {
  siteId: string;
  siteName: string;
  /** 次の差し替えで表示が変わるか（版を固定していない参照） */
  followsLatest: boolean;
}

/** 組織内の全サイトの下書きを調べ、素材の利用箇所を返す。 */
async function usageOf(tx: Tx, ctx: OrgContext, assetIds: string[]): Promise<AssetUsage[]> {
  const rows = await tx
    .select({ siteId: sites.id, siteName: sites.name, document: siteRevisions.document })
    .from(sites)
    .innerJoin(siteRevisions, eq(siteRevisions.id, sites.draftRevisionId))
    .where(and(eq(sites.orgId, ctx.orgId), isNull(sites.archivedAt)));
  const wanted = new Set(assetIds);
  const out: AssetUsage[] = [];
  for (const row of rows) {
    let refs: AssetUse[];
    try {
      refs = collectAssetRefs(migrateDocument(row.document).document);
    } catch {
      continue;
    }
    for (const r of refs) {
      if (wanted.has(r.assetId))
        out.push({
          ...r,
          siteId: row.siteId,
          siteName: row.siteName,
          followsLatest: r.version === undefined,
        });
    }
  }
  return out;
}

export async function getAsset(ctx: OrgContext, assetId: string) {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    const asset = await loadAsset(tx, ctx, assetId);
    const versions = await tx
      .select()
      .from(assetVersions)
      .where(and(eq(assetVersions.assetId, asset.id), eq(assetVersions.orgId, ctx.orgId)))
      .orderBy(desc(assetVersions.version));
    const usage = await usageOf(tx, ctx, [asset.id]);
    return { asset, versions, usage };
  });
}

/** 利用中の素材は削除しない（公開中のページが壊れるため）。 */
export async function deleteAsset(ctx: OrgContext, assetId: string) {
  requirePermission(ctx, 'asset.upload');
  return inOrg(ctx, async (tx) => {
    const asset = await loadAsset(tx, ctx, assetId);
    const usage = await usageOf(tx, ctx, [asset.id]);
    if (usage.length > 0)
      throw conflict(
        'asset_in_use',
        '利用中の素材は削除できません。先に利用箇所から外してください',
        { usage },
      );
    await tx.update(assets).set({ deletedAt: new Date() }).where(eq(assets.id, asset.id));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'asset.delete',
      targetType: 'asset',
      targetId: asset.id,
    });
  });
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
