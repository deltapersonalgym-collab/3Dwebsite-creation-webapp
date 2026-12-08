import { api, requireOrg } from '@/server/http';
import { cancelAiRun } from '@/server/services/ai';

/** 待機中・実行中の依頼を中止する。完了済みの依頼はそのまま返す */
export const POST = api<{ orgId: string; siteId: string; runId: string }>(
  async (_req, { orgId, siteId, runId }) => {
    const ctx = await requireOrg(orgId, 'site.edit');
    return { run: await cancelAiRun(ctx, siteId, runId) };
  },
);
