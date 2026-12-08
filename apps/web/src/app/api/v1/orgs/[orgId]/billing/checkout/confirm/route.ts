import { api, readJson, requireOrg } from '@/server/http';
import { confirmCheckout } from '@/server/services/billing';

/** 決済画面から戻ったときに状態を取り直す */
export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  const body = (await readJson(req)) as { sessionId?: unknown };
  return confirmCheckout(ctx, body.sessionId);
});
