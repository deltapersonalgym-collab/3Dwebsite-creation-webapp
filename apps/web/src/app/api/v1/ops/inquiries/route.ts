import { getDb } from '@/server/db/client';
import { api, currentUser } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { opsListInquiries } from '@/server/services/sales';

/** Enterprise inquiries (operators only) */
export const GET = api(async (req) => {
  const op = requireOperator(getDb(), await currentUser());
  return opsListInquiries(op, req.nextUrl.searchParams.get('status'));
});
