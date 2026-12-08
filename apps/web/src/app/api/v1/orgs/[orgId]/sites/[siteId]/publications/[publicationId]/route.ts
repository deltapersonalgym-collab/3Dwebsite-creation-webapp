import { api, requireOrg } from '@/server/http';
import { getPublication } from '@/server/services/publications';

export const GET = api<{ orgId: string; siteId: string; publicationId: string }>(
  async (_req, { orgId, siteId, publicationId }) => {
    const ctx = await requireOrg(orgId, 'site.view');
    return { publication: await getPublication(ctx, siteId, publicationId) };
  },
);
