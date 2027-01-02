import { api, requestUiLocale, requireOrg } from '@/server/http';
import { inLanguage } from '@/server/i18n-errors';
import { getInsights } from '@/server/services/insights';

/** 成果：期間（?days=7|28|90）の流入・フォーム・検索データと改善案 */
export const GET = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const days = Number(req.nextUrl.searchParams.get('days') ?? '28');
  const { search, ...rest } = await getInsights(ctx, siteId, days);
  return { insights: { ...rest, search: inLanguage(await requestUiLocale(req), search) } };
});
