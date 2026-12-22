import { getDb } from '@/server/db/client';
import { api, currentUser, readJson } from '@/server/http';
import { requireOperator } from '@/server/services/extension-review';
import { opsDeleteInquiry, opsSetInquiryStatus } from '@/server/services/sales';

type Params = { inquiryId: string };

export const PATCH = api<Params>(async (req, { inquiryId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return opsSetInquiryStatus(op, inquiryId, await readJson(req));
});

export const DELETE = api<Params>(async (_req, { inquiryId }) => {
  const op = requireOperator(getDb(), await currentUser());
  return opsDeleteInquiry(op, inquiryId);
});
