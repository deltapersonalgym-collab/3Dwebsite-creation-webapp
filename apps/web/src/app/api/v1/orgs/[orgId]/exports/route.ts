import { NextResponse } from 'next/server';
import { api, rateLimit, requestUiLocale, requireOrg } from '@/server/http';
import { inLanguage } from '@/server/i18n-errors';
import { listExports, requestExport } from '@/server/services/org-data';

/** データの書き出しの履歴（所有者・管理者） */
export const GET = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.export');
  const locale = await requestUiLocale(req);
  return { exports: (await listExports(ctx)).map((x) => inLanguage(locale, x)) };
});

/** データの書き出しを依頼する。作成中のものがあればそれを 200 で返す。完了はメールと GET で知らせる */
export const POST = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.export');
  await rateLimit(`org-export:${ctx.orgId}`, 10, 86_400);
  const r = await requestExport(ctx);
  return NextResponse.json(r, { status: r.created ? 202 : 200 });
});
