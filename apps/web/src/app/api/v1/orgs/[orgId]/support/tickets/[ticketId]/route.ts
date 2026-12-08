import { api, requireOrg } from '@/server/http';
import { getTicket } from '@/server/services/support';

export const GET = api<{ orgId: string; ticketId: string }>(async (_req, { orgId, ticketId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  return getTicket(ctx, ticketId);
});
