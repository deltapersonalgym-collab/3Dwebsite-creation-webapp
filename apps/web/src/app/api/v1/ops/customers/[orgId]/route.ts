import { getDb } from '@/server/db/client';
import { api, currentUser } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { opsCustomerDetail } from '@/server/services/ops-customers';

export const GET = api<{ orgId: string }>(async (_req, { orgId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return opsCustomerDetail(op, orgId);
});
