import { api, requireOrg } from '@/server/http';
import { replaceAsset } from '@/server/services/assets';
import { readUpload } from '@/server/upload';

/** 差し替え（新しい版の追加） */
export const POST = api<{ orgId: string; assetId: string }>(async (req, { orgId, assetId }) => {
  const ctx = await requireOrg(orgId, 'asset.upload');
  const { bytes, filename } = await readUpload(req);
  return replaceAsset(ctx, assetId, { bytes, filename });
});
