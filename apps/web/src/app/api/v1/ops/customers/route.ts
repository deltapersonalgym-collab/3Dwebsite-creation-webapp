import { getDb } from '@/server/db/client';
import { api, currentUser } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { opsListCustomers } from '@/server/services/ops-customers';

/** 顧客（組織）の一覧：契約の状態・利用量・問い合わせ（運営者だけ） */
export const GET = api(async (req) => {
  const op = requireOperator(getDb(), await currentUser());
  return opsListCustomers(op, req.nextUrl.searchParams.get('q'));
});
