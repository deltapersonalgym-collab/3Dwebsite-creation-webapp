import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { startCheckout } from '@/server/services/billing';

/** 有料プランの申込（決済サービスの決済画面の URL を返す） */
export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'billing.manage');
  await rateLimit(`billing-checkout:${orgId}`, 20, 3600);
  return startCheckout({ ...ctx, userEmail: ctx.user.email }, await readJson(req));
});
