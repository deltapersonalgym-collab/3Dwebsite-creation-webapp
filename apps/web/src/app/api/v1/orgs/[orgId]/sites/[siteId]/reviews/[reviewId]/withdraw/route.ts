import { api, requireOrg } from '@/server/http';
import { withdrawReview } from '@/server/services/reviews';

/** 承認待ちの依頼を取り下げる（依頼した人か承認者） */
export const POST = api<{ orgId: string; siteId: string; reviewId: string }>(
  async (_req, { orgId, siteId, reviewId }) => {
    const ctx = await requireOrg(orgId, 'site.view');
    return { review: await withdrawReview(ctx, siteId, reviewId) };
  },
);
