import { api, readJson, requireOrg } from '@/server/http';
import { decideReview } from '@/server/services/reviews';

/**
 * 承認・差し戻し。本文: { decision: 'approve' | 'reject', note? }（差し戻しは理由が必須）。
 * 自分の依頼は承認できない（403）。依頼の後に下書きが変わっていたら 409 review_outdated。
 */
export const POST = api<{ orgId: string; siteId: string; reviewId: string }>(
  async (req, { orgId, siteId, reviewId }) => {
    const ctx = await requireOrg(orgId, 'site.approve');
    return { review: await decideReview(ctx, siteId, reviewId, await readJson(req)) };
  },
);
