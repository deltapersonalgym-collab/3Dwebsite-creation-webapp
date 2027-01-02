import { api, readJson, requireOrg } from '@/server/http';
import { getDraft, updateSite } from '@/server/services/sites';

type P = { orgId: string; siteId: string };

/** 編集中の最新版（下書き）と設計データ */
export const GET = api<P>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return getDraft(ctx, siteId);
});

/** The name needs another permission than archiving: `updateSite` asks for the one of each */
export const PATCH = api<P>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return { site: await updateSite(ctx, siteId, await readJson(req)) };
});
