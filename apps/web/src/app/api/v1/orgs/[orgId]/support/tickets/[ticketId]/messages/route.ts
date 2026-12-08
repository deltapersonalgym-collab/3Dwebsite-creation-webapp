import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { replyAsCustomer } from '@/server/services/support';

/** 問い合わせへの返信（解決済みなら再び開く） */
export const POST = api<{ orgId: string; ticketId: string }>(async (req, { orgId, ticketId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  await rateLimit(`support:${ctx.userId}`, 20, 3600);
  return replyAsCustomer(ctx, ticketId, await readJson(req));
});
