import { cookies } from 'next/headers';
import { getDb } from '@/server/db/client';
import { notFound } from '@/server/errors';
import { api, currentUser } from '@/server/http';
import { findShare, readSharedStill, shareCookieName, shareViewer } from '@/server/services/shares';
import { sendFile } from '@/server/stored-file';

/** A picture of the 3D, for those who may see the shared draft */
export const GET = api<{ token: string; stillId: string }>(async (req, { token, stillId }) => {
  const db = getDb();
  const share = await findShare(db, token);
  if (!share) throw notFound('画像');
  const jar = await cookies();
  const user = await currentUser();
  const viewer = await shareViewer(
    db,
    share,
    jar.get(shareCookieName(share.id))?.value,
    user?.id ?? null,
  );
  if (!viewer) throw notFound('画像');
  return sendFile(req, await readSharedStill(db, share, stillId), 'private, no-cache');
});
