import { api, requireOrg } from '@/server/http';
import { readStill } from '@/server/services/stills';
import { sendFile } from '@/server/stored-file';

/** A picture never changes: another one has another ID */
export const GET = api<{ orgId: string; siteId: string; stillId: string }>(
  async (req, { orgId, siteId, stillId }) => {
    const ctx = await requireOrg(orgId, 'site.view');
    const file = await readStill(ctx, siteId, stillId);
    return sendFile(req, file, 'private, max-age=31536000, immutable');
  },
);
