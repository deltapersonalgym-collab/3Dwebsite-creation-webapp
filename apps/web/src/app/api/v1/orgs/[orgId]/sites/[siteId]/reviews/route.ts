import { NextResponse } from 'next/server';
import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { getReviewSummary, requestReview } from '@/server/services/reviews';

/** 承認の状態：組織で承認が必要か、下書きの版、その版への依頼、履歴 */
export const GET = api<{ orgId: string; siteId: string }>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return getReviewSummary(ctx, siteId);
});

/**
 * 下書きの先頭の版の承認を依頼する。本文: { revisionId, note? }。
 * 下書きが先に進んでいれば 409 revision_conflict。同じ版の依頼が既にあればそれを 200 で返す。
 */
export const POST = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.edit');
  await rateLimit(`review:${ctx.userId}`, 120, 3600);
  const { review, created } = await requestReview(ctx, siteId, await readJson(req));
  return NextResponse.json({ review, created }, { status: created ? 201 : 200 });
});
