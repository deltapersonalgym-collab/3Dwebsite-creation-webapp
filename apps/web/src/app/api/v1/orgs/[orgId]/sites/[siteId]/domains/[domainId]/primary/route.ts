import { api, readJson, requireOrg } from '@/server/http';
import { setPrimaryDomain } from '@/server/services/domains';

/** 主ドメイン（正規のホスト名）にする・解除する。本文: { primary: boolean } */
export const POST = api<{ orgId: string; siteId: string; domainId: string }>(
  async (req, { orgId, siteId, domainId }) => {
    const ctx = await requireOrg(orgId, 'site.publish');
    return { domain: await setPrimaryDomain(ctx, siteId, domainId, await readJson(req)) };
  },
);
