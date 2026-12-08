import { api, requireOrg } from '@/server/http';
import { getInsights } from '@/server/services/insights';

/** 成果：期間（?days=7|28|90）の流入・フォーム・検索データと改善案 */
export const GET = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const days = Number(req.nextUrl.searchParams.get('days') ?? '28');
  return { insights: await getInsights(ctx, siteId, days) };
});
