import { api, requireOrg } from '@/server/http';
import { deleteVersions, replaceAsset } from '@/server/services/assets';
import { readUpload } from '@/server/upload';

type P = { orgId: string; assetId: string };

/** 差し替え（新しい版の追加） */
export const POST = api<P>(async (req, { orgId, assetId }) => {
  const ctx = await requireOrg(orgId, 'asset.upload');
  const { bytes, filename } = await readUpload(req);
  return replaceAsset(ctx, assetId, { bytes, filename });
});

/** `?v=1,2`: these earlier versions. Answers with what is left */
export const DELETE = api<P>(async (req, { orgId, assetId }) => {
  const ctx = await requireOrg(orgId, 'asset.upload');
  const versions = (req.nextUrl.searchParams.get('v') ?? '').split(',').map(Number);
  return deleteVersions(ctx, assetId, versions);
});
