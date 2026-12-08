import { api, readJson, requireOrg } from '@/server/http';
import { updateFactSyncSettings } from '@/server/services/fact-sync';

/** 自動反映の範囲を変える。本文: { autoKeys: string[] }（空なら差分承認だけ） */
export const PUT = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.publish');
  return { settings: await updateFactSyncSettings(ctx, siteId, await readJson(req)) };
});
