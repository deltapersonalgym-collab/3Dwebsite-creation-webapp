import { cookies } from 'next/headers';
import { getDb } from '@/server/db/client';
import { api, currentUser } from '@/server/http';
import { notFound } from '@/server/errors';
import { findShare, readSharedAsset, shareCookieName, shareViewer } from '@/server/services/shares';

/** 限定共有の閲覧者に、共有された版が参照する素材だけを返す */
export const GET = api<{ token: string; assetId: string }>(async (req, { token, assetId }) => {
  const db = getDb();
  const share = await findShare(db, token);
  if (!share) throw notFound('素材');
  const jar = await cookies();
  const user = await currentUser();
  const viewer = await shareViewer(
    db,
    share,
    jar.get(shareCookieName(share.id))?.value,
    user?.id ?? null,
  );
  if (!viewer) throw notFound('素材');
  const v = Number(req.nextUrl.searchParams.get('v') ?? '') || undefined;
  const { version, body } = await readSharedAsset(db, share, assetId, v);
  return new Response(new Uint8Array(body), {
    headers: {
      'content-type': version.contentType,
      'content-length': String(body.length),
      'cache-control': 'private, no-cache',
      'x-content-type-options': 'nosniff',
      'content-security-policy':
        "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      etag: `"${version.sha256}"`,
    },
  });
});
