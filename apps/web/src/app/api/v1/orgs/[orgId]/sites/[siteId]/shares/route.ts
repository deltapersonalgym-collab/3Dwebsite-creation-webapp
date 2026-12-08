import { NextResponse } from 'next/server';
import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { createShare, listShares } from '@/server/services/shares';

/** 下書きの限定共有の一覧 */
export const GET = api<{ orgId: string; siteId: string }>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return { shares: await listShares(ctx, siteId) };
});

/** 限定共有を作る。本文: { label, emails[], expiresInDays?, pinRevision? } */
export const POST = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.edit');
  await rateLimit(`share-create:${ctx.userId}`, 60, 3600);
  const share = await createShare(ctx, siteId, await readJson(req));
  return NextResponse.json({ share }, { status: 201 });
});
