import { api, requestUiLocale, requireOrg } from '@/server/http';
import { inLanguage } from '@/server/i18n-errors';
import { getAiRun } from '@/server/services/ai';

export const GET = api<{ orgId: string; siteId: string; runId: string }>(
  async (req, { orgId, siteId, runId }) => {
    const ctx = await requireOrg(orgId, 'site.view');
    const run = await getAiRun(ctx, siteId, runId);
    return { run: inLanguage(await requestUiLocale(req), run) };
  },
);
