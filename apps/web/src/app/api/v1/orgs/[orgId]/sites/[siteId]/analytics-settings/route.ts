import { api, readJson, requireOrg } from '@/server/http';
import { updateAnalyticsSettings } from '@/server/services/insights';

/** 閲覧の集計の方式。本文: { mode: 'off' | 'consent_required' | 'anonymous' } */
export const PUT = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'analytics.manage');
  return { settings: await updateAnalyticsSettings(ctx, siteId, await readJson(req)) };
});
