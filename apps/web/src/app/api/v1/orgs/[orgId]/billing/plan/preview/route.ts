import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { previewPlanChange } from '@/server/services/billing';

/** What a change of plan or interval costs now and when it takes effect. Nothing is changed */
export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'billing.manage');
  await rateLimit(`billing-preview:${orgId}`, 60, 3600);
  return { preview: await previewPlanChange(ctx, await readJson(req)) };
});
