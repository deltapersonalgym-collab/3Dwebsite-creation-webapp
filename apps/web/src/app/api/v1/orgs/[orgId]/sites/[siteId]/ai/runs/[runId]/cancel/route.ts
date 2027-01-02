import { api, requestUiLocale, requireOrg } from '@/server/http';
import { inLanguage } from '@/server/i18n-errors';
import { cancelAiRun } from '@/server/services/ai';

/** 待機中・実行中の依頼を中止する。完了済みの依頼はそのまま返す */
export const POST = api<{ orgId: string; siteId: string; runId: string }>(
  async (req, { orgId, siteId, runId }) => {
    const ctx = await requireOrg(orgId, 'site.edit');
    const run = await cancelAiRun(ctx, siteId, runId);
    return { run: inLanguage(await requestUiLocale(req), run) };
  },
);
