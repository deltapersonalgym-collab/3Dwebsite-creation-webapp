import { api, requireOrg } from '@/server/http';
import { listMembers } from '@/server/services/members';

export const GET = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  return listMembers(ctx);
});
