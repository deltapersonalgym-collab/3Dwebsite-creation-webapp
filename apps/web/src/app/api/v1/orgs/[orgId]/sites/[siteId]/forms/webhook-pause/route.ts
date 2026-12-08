import { z } from 'zod';
import { api, readJson, requireOrg } from '@/server/http';
import { setWebhookPaused } from '@/server/services/forms';

const Body = z.object({ paused: z.boolean() });

/** CRM への送信を一時停止・再開する。本文: { paused: boolean }。再開すると保留分を送る */
export const POST = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'forms.manage');
  const { paused } = Body.parse(await readJson(req));
  return setWebhookPaused(ctx, siteId, paused);
});
