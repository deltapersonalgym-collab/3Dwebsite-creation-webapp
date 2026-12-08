import { api, requireOrg } from '@/server/http';
import { listAuditEvents } from '@/server/services/audit-log';

/**
 * 組織の監査履歴（新しい順）。クエリ: category, actorUserId, siteId, from, to（日本時間の日付）, cursor, limit。
 * 所有者・管理者だけ（audit.view）
 */
export const GET = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'audit.view');
  return listAuditEvents(ctx, Object.fromEntries(req.nextUrl.searchParams));
});
