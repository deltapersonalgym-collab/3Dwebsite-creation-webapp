import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { changePlan, withdrawPlanChange } from '@/server/services/billing';

/** プランの変更（上位はすぐに日割りで精算、下位と年払い→月払いは期間の終わりから） */
export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'billing.manage');
  await rateLimit(`billing-plan:${orgId}`, 30, 3600);
  return changePlan(ctx, await readJson(req));
});

/** Withdraw the change that waits for the end of the period */
export const DELETE = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'billing.manage');
  await rateLimit(`billing-plan:${orgId}`, 30, 3600);
  return withdrawPlanChange(ctx);
});
