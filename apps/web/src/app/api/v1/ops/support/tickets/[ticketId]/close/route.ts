import { getDb } from '@/server/db/client';
import { api, currentUser } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { opsCloseTicket } from '@/server/services/support';

export const POST = api<{ ticketId: string }>(async (_req, { ticketId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return opsCloseTicket(op, ticketId);
});
