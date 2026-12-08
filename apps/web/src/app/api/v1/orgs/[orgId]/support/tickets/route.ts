import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import { createTicket, listTickets } from '@/server/services/support';

/** 自分が見られる問い合わせの一覧 */
export const GET = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  return { tickets: await listTickets(ctx) };
});

/** 運営者への問い合わせ */
export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  await rateLimit(`support:${ctx.userId}`, 20, 3600);
  return createTicket(ctx, await readJson(req));
});
