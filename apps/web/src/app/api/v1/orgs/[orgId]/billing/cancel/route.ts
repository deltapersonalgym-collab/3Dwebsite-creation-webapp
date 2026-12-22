import { z } from 'zod';
import { api, readJson, requireOrg } from '@/server/http';
import { setCancellation } from '@/server/services/billing';

const Body = z.object({
  cancel: z.boolean(),
  /** Continue on the Free plan when the contract ends, instead of closing the public sites */
  continueFree: z.boolean().optional(),
});

/** 期間の終わりでの解約（cancel: false で取り消し） */
export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'billing.manage');
  const { cancel, continueFree } = Body.parse(await readJson(req));
  return setCancellation(ctx, cancel, { continueFree });
});
