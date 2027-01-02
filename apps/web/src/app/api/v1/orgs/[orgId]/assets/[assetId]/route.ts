import { api, readJson, requireOrg } from '@/server/http';
import { deleteAsset, getAsset, updateAssetMeta } from '@/server/services/assets';

type P = { orgId: string; assetId: string };

/** 素材の情報・版の一覧・利用箇所（差し替えの影響） */
export const GET = api<P>(async (_req, { orgId, assetId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return getAsset(ctx, assetId);
});

export const PATCH = api<P>(async (req, { orgId, assetId }) => {
  const ctx = await requireOrg(orgId, 'asset.upload');
  return { asset: await updateAssetMeta(ctx, assetId, await readJson(req)) };
});

/** `?archived=<site ID>,…`: the archived sites that lose the file. The person was told about each of them */
export const DELETE = api<P>(async (req, { orgId, assetId }) => {
  const ctx = await requireOrg(orgId, 'asset.upload');
  await deleteAsset(ctx, assetId, req.nextUrl.searchParams.get('archived')?.split(','));
  return { ok: true };
});
