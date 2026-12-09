import { NextResponse } from 'next/server';
import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { requestRestoreReview } from '@/server/services/reviews';

/**
 * 過去の公開版へ戻す承認を依頼する（D-14。承認が必須の組織）。本文: { publicationId, note? }。
 * 同じ戻す先・同じ配信中の公開版の承認待ちがあればそれを 200 で返す。承認が任意の組織では 400（直ちに戻せる）。
 */
export const POST = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.publish');
  await rateLimit(`review:${ctx.userId}`, 120, 3600);
  const { review, created } = await requestRestoreReview(ctx, siteId, await readJson(req));
  return NextResponse.json({ review, created }, { status: created ? 201 : 200 });
});
