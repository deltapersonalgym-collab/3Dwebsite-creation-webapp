import { api, requireOrg } from '@/server/http';
import { readAssetFile, readAssetThumbnail } from '@/server/services/assets';
import { sendFile } from '@/server/stored-file';

/** 管理画面用の素材ファイル配信（メンバーのみ）。SVG は sandbox で隔離する。 */
export const GET = api<{ orgId: string; assetId: string }>(async (req, { orgId, assetId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const v = Number(req.nextUrl.searchParams.get('v') ?? '') || undefined;
  // ?thumb=1 asks for a small version. Formats without one are answered with the original
  const thumb = req.nextUrl.searchParams.has('thumb')
    ? await readAssetThumbnail(ctx, assetId, v)
    : null;
  const { version, body } = thumb ?? (await readAssetFile(ctx, assetId, v));
  const file = {
    contentType: thumb?.contentType ?? version.contentType,
    etag: `"${version.sha256}${thumb ? '-thumb' : ''}"`,
    read: async () => body,
  };
  return sendFile(req, file, v ? 'private, max-age=31536000, immutable' : 'private, no-cache', {
    'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(version.originalFilename)}`,
  });
});
