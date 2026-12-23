import { api, requireOrg } from '@/server/http';
import { continueOnFree } from '@/server/services/billing';

/** Continue on the Free plan after the paid contract has ended */
export const POST = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'billing.manage');
  return continueOnFree(ctx);
});
