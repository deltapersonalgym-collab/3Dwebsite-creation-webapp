import { api, readJson, requireOrg } from '@/server/http';
import { undoRevision } from '@/server/services/sites';

export const POST = api<{ orgId: string; siteId: string; revisionId: string }>(
  async (req, { orgId, siteId, revisionId }) => {
    const ctx = await requireOrg(orgId, 'site.edit');
    return undoRevision(ctx, siteId, revisionId, await readJson(req));
  },
);
