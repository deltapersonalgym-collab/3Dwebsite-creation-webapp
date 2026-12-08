import { api, requireOrg } from '@/server/http';
import { disconnectSearch } from '@/server/services/search-console';

/** 検索データの接続を外す（Google 側の認可も取り消し、取り込んだデータを消す） */
export const DELETE = api<{ orgId: string; siteId: string }>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'analytics.manage');
  await disconnectSearch(ctx, siteId);
  return { ok: true };
});
