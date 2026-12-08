import { api, requireOrg } from '@/server/http';
import { discardProposal } from '@/server/services/ai';

/** 部品単位の AI 編集の提案を破棄する（下書きは変えない） */
export const POST = api<{ orgId: string; siteId: string; runId: string }>(
  async (_req, { orgId, siteId, runId }) => {
    const ctx = await requireOrg(orgId, 'site.edit');
    return { run: await discardProposal(ctx, siteId, runId) };
  },
);
