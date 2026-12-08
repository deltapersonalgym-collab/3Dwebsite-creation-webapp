import { getDb } from '@/server/db/client';
import { api, currentUser } from '@/server/http';
import { listExtensionsForReview, requireOperator } from '@/server/services/extension-review';

/** 審査・停止・掲載の管理の対象（運営者だけ） */
export const GET = api(async () => {
  const op = requireOperator(getDb(), await currentUser());
  return { extensions: await listExtensionsForReview(op) };
});
