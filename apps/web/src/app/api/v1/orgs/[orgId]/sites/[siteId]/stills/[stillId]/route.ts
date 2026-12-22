import { api, requireOrg } from '@/server/http';
import { UPLOADED_FILE_CSP } from '@/server/security-headers';
import { readStill } from '@/server/services/stills';

/** A picture never changes: another one has another ID */
export const GET = api<{ orgId: string; siteId: string; stillId: string }>(
  async (_req, { orgId, siteId, stillId }) => {
    const ctx = await requireOrg(orgId, 'site.view');
    const file = await readStill(ctx, siteId, stillId);
    return new Response(new Uint8Array(file.body), {
      headers: {
        'content-type': file.contentType,
        'content-length': String(file.body.length),
        'cache-control': 'private, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'content-security-policy': UPLOADED_FILE_CSP,
        etag: file.etag,
      },
    });
  },
);
