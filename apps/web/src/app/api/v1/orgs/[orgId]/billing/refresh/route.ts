import { api, requireOrg } from '@/server/http';
import { refreshBilling } from '@/server/services/billing';

/** Read the contract from the payment service again (after a visit to its customer portal) */
export const POST = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'billing.manage');
  return refreshBilling(ctx);
});
