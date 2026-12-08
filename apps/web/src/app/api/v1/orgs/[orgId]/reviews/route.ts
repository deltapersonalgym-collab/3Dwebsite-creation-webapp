import { api, requireOrg } from '@/server/http';
import { listPendingReviews } from '@/server/services/reviews';

/** 組織の承認待ちの一覧（承認者の受け箱） */
export const GET = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return listPendingReviews(ctx);
});
