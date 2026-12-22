import { cookies } from 'next/headers';
import { getDb } from '@/server/db/client';
import { notFound } from '@/server/errors';
import { api, currentUser } from '@/server/http';
import { UPLOADED_FILE_CSP } from '@/server/security-headers';
import { findShare, readSharedStill, shareCookieName, shareViewer } from '@/server/services/shares';

/** A picture of the 3D, for those who may see the shared draft */
export const GET = api<{ token: string; stillId: string }>(async (_req, { token, stillId }) => {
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
  const file = await readSharedStill(db, share, stillId);
  return new Response(new Uint8Array(file.body), {
    headers: {
      'content-type': file.contentType,
      'content-length': String(file.body.length),
      'cache-control': 'private, no-cache',
      'x-content-type-options': 'nosniff',
      'content-security-policy': UPLOADED_FILE_CSP,
      etag: file.etag,
    },
  });
});
