import { NextResponse } from 'next/server';
import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { restorePublication } from '@/server/services/publications';

/** 過去の公開版へ戻す。本文: { requestId, publicationId }。すぐに配信が切り替わる */
export const POST = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.publish');
  await rateLimit(`publish:${ctx.userId}`, 120, 3600);
  const { publication, created } = await restorePublication(ctx, siteId, await readJson(req));
  return NextResponse.json(
    { publication, created },
    { status: created ? 201 : 200, headers: { 'cache-control': 'no-store' } },
  );
});
