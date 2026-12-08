import { getDb } from '@/server/db/client';
import { api, currentUser } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { opsGetTicket } from '@/server/services/support';

export const GET = api<{ ticketId: string }>(async (_req, { ticketId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return opsGetTicket(op, ticketId);
});
