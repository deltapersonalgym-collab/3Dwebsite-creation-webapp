import { api, readJson, requireOrg } from '@/server/http';
import { setBrandLock } from '@/server/services/sites';

/** ブランド（色・書体・ロゴ・アイコン）の固定と解除。本文: { locked: boolean } */
export const PUT = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'brand.manage');
  const site = await setBrandLock(ctx, siteId, await readJson(req));
  return { site: { id: site.id, brandLockedAt: site.brandLockedAt } };
});
