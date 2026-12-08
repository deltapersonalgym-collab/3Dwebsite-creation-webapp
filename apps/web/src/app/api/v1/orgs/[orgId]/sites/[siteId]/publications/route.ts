import { NextResponse } from 'next/server';
import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { listPublications, requestPublish } from '@/server/services/publications';

/** 公開版の履歴（新しい順）と、配信中の公開版 */
export const GET = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const limit = Number(req.nextUrl.searchParams.get('limit') ?? 30) || 30;
  return listPublications(ctx, siteId, limit);
});

/**
 * 下書きを公開する。本文: { requestId, revisionId }。受け付けたら 202（同じ requestId の再送は 200）。
 * 公開前検査で問題があれば 422、処理中の公開があれば 409。完了は GET で確認する。
 */
export const POST = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.publish');
  await rateLimit(`publish:${ctx.userId}`, 120, 3600);
  const { publication, created } = await requestPublish(ctx, siteId, await readJson(req));
  return NextResponse.json(
    { publication, created },
    { status: created ? 202 : 200, headers: { 'cache-control': 'no-store' } },
  );
});
