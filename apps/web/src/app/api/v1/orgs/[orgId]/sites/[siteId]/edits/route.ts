import { api, readJson, requireOrg } from '@/server/http';
import { applyEdit } from '@/server/services/sites';

/** 型付き差分の適用。本文: { baseRevisionId, ops, summary?, rebase? }。基準版が古ければ 409。 */
export const POST = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.edit');
  return applyEdit(ctx, siteId, await readJson(req), 'manual');
});
