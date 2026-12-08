import { api, requireOrg } from '@/server/http';
import { listSearchProperties } from '@/server/services/search-console';

/** 接続した Google アカウントで読めるプロパティ（許可済みプロパティ） */
export const GET = api<{ orgId: string; siteId: string }>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'analytics.manage');
  return { properties: await listSearchProperties(ctx, siteId) };
});
