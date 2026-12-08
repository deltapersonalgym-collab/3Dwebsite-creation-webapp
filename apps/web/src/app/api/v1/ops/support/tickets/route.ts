import { getDb } from '@/server/db/client';
import { api, currentUser } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { opsListTickets } from '@/server/services/support';

/** 問い合わせの一覧（運営者だけ） */
export const GET = api(async (req) => {
  const op = requireOperator(getDb(), await currentUser());
  return opsListTickets(op, req.nextUrl.searchParams.get('status'));
});
