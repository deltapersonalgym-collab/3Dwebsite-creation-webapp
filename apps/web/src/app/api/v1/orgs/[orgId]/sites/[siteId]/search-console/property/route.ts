import { z } from 'zod';
import { api, readJson, requireOrg } from '@/server/http';
import { chooseSearchProperty } from '@/server/services/search-console';

const Body = z.object({ property: z.string().min(1).max(500) });

/** プロパティを選んで接続を完了し、取り込みを始める。本文: { property } */
export const PUT = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'analytics.manage');
  const { property } = Body.parse(await readJson(req));
  return { search: await chooseSearchProperty(ctx, siteId, property) };
});
