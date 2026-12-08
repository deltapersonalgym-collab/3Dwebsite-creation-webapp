import { api, requireOrg } from '@/server/http';
import { getAiRun } from '@/server/services/ai';

export const GET = api<{ orgId: string; siteId: string; runId: string }>(
  async (_req, { orgId, siteId, runId }) => {
    const ctx = await requireOrg(orgId, 'site.view');
    return { run: await getAiRun(ctx, siteId, runId) };
  },
);
