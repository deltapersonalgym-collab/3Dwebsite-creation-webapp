import { cookies } from 'next/headers';
import { getDb } from '@/server/db/client';
import { api, currentUser } from '@/server/http';
import { notFound } from '@/server/errors';
import { findShare, readSharedAsset, shareCookieName, shareViewer } from '@/server/services/shares';
import { sendFile } from '@/server/stored-file';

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
  const query = req.nextUrl.searchParams;
  const v = Number(query.get('v') ?? '') || undefined;
  const { file } = await readSharedAsset(db, share, assetId, v, query.has('texture'));
  return sendFile(req, file, 'private, no-cache');
});
