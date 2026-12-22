import { api, requireOrg } from '@/server/http';
import { UPLOADED_FILE_CSP } from '@/server/security-headers';
import { readAssetFile } from '@/server/services/assets';

/** 管理画面用の素材ファイル配信（メンバーのみ）。SVG は sandbox で隔離する。 */
export const GET = api<{ orgId: string; assetId: string }>(async (req, { orgId, assetId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const v = Number(req.nextUrl.searchParams.get('v') ?? '') || undefined;
  const { version, body } = await readAssetFile(ctx, assetId, v);
  return new Response(new Uint8Array(body), {
    headers: {
      'content-type': version.contentType,
      'content-length': String(body.length),
      'cache-control': v ? 'private, max-age=31536000, immutable' : 'private, no-cache',
      'x-content-type-options': 'nosniff',
      'content-security-policy': UPLOADED_FILE_CSP,
      'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(version.originalFilename)}`,
      etag: `"${version.sha256}"`,
    },
  });
});
