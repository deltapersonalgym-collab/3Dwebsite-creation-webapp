import { api, readJson, requireOrg } from '@/server/http';
import { changePlan } from '@/server/services/billing';

/** プランの変更（日割りで精算） */
export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'billing.manage');
  return changePlan(ctx, await readJson(req));
});
