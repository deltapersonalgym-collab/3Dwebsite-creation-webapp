import { api, readJson, requireOrg } from '@/server/http';
import { moveDomain } from '@/server/services/domains';

/** 同じ組織の別サイトへ付け替える。本文: { siteId }。確認・証明書は引き継ぐ */
export const POST = api<{ orgId: string; siteId: string; domainId: string }>(
  async (req, { orgId, siteId, domainId }) => {
    const ctx = await requireOrg(orgId, 'site.publish');
    return { domain: await moveDomain(ctx, siteId, domainId, await readJson(req)) };
  },
);
