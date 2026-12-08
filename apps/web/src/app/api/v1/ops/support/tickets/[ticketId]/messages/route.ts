import { getDb } from '@/server/db/client';
import { api, currentUser, readJson } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { opsReply } from '@/server/services/support';

/** 運営者の返信（作成者にメールで知らせる） */
export const POST = api<{ ticketId: string }>(async (req, { ticketId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return opsReply(op, ticketId, await readJson(req));
});
