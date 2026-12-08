import { api, requireOrg } from '@/server/http';
import { getBillingOverview } from '@/server/services/billing';

/** 契約・利用量・請求書 */
export const GET = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  return getBillingOverview(ctx);
});
