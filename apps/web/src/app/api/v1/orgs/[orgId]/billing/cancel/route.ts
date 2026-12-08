import { z } from 'zod';
import { api, readJson, requireOrg } from '@/server/http';
import { setCancellation } from '@/server/services/billing';

/** 期間の終わりでの解約（cancel: false で取り消し） */
export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'billing.manage');
  const { cancel } = z.object({ cancel: z.boolean() }).parse(await readJson(req));
  return setCancellation(ctx, cancel);
});
