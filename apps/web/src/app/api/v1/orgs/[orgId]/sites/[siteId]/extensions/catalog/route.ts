import { api, requireOrg } from '@/server/http';
import { listCatalog } from '@/server/services/extensions';

/** 導入できる拡張の一覧（公式を先頭に） */
export const GET = api<{ orgId: string; siteId: string }>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return { extensions: await listCatalog(ctx, siteId) };
});
