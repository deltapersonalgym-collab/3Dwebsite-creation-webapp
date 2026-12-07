import { api, readJson, requireOrg } from '@/server/http';
import { reviewFact } from '@/server/services/facts';

export const POST = api<{ orgId: string; siteId: string; factId: string }>(
  async (req, { orgId, siteId, factId }) => {
    const ctx = await requireOrg(orgId, 'facts.verify');
    return { fact: await reviewFact(ctx, siteId, factId, await readJson(req)) };
  },
);
