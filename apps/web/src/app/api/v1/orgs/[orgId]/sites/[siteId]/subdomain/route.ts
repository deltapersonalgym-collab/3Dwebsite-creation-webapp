import { api, readJson, requireOrg } from '@/server/http';
import { updateSubdomain } from '@/server/services/domains';

/** 公開用サブドメインを変える。本文: { subdomain } */
export const PUT = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.publish');
  return updateSubdomain(ctx, siteId, await readJson(req));
});
