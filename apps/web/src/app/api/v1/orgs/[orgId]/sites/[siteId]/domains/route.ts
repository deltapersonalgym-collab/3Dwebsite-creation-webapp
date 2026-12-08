import { NextResponse } from 'next/server';
import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { addDomain } from '@/server/services/domains';

/** 独自ドメインを追加する。本文: { hostname }。所有確認の TXT レコードを案内する */
export const POST = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.publish');
  await rateLimit(`domain-add:${ctx.orgId}`, 50, 3600);
  const { domain, created } = await addDomain(ctx, siteId, await readJson(req));
  return NextResponse.json({ domain, created }, { status: created ? 201 : 200 });
});
