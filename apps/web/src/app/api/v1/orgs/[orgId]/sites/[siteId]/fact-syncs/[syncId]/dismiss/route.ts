import { api, requireOrg } from '@/server/http';
import { dismissFactSync } from '@/server/services/fact-sync';

/** 変更案を見送る */
export const POST = api<{ orgId: string; siteId: string; syncId: string }>(
  async (_req, { orgId, siteId, syncId }) => {
    const ctx = await requireOrg(orgId, 'site.approve');
    return { sync: await dismissFactSync(ctx, siteId, syncId) };
  },
);
