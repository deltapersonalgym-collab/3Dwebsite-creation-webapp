import { api, requireOrg } from '@/server/http';
import { startSearchConnect } from '@/server/services/search-console';

/** 検索データの接続を始める。応答の authorizeUrl（Google の同意画面）へ移動する */
export const POST = api<{ orgId: string; siteId: string }>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'analytics.manage');
  return startSearchConnect(ctx, siteId);
});
