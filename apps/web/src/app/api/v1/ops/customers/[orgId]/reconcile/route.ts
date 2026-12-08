import { getDb } from '@/server/db/client';
import { api, currentUser } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { opsReconcile } from '@/server/services/ops-customers';

/** 決済サービスの状態を取り直す（運営者だけ。監査履歴に残す） */
export const POST = api<{ orgId: string }>(async (_req, { orgId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return opsReconcile(op, orgId);
});
