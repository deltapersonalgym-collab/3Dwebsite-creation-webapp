import { api, rateLimit, requireOrg } from '@/server/http';
import { auditEventsCsv } from '@/server/services/audit-log';

/** 監査履歴を CSV で書き出す（一覧と同じ絞り込み。UTF-8・BOM 付き） */
export const GET = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'audit.view');
  await rateLimit(`audit-csv:${ctx.userId}`, 30, 3600);
  const csv = await auditEventsCsv(ctx, Object.fromEntries(req.nextUrl.searchParams));
  const date = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="audit-${date}.csv"`,
      'cache-control': 'no-store',
    },
  });
});
