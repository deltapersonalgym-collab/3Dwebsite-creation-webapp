import { api, requireOrg } from '@/server/http';
import { closeTicketAsCustomer } from '@/server/services/support';

export const POST = api<{ orgId: string; ticketId: string }>(async (_req, { orgId, ticketId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  return closeTicketAsCustomer(ctx, ticketId);
});
