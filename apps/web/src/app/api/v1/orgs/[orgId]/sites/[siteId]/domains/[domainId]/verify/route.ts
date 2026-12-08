import { api, rateLimit, requireOrg } from '@/server/http';
import { verifyDomain } from '@/server/services/domains';

/** 所有確認（DNS の TXT レコード）を行い、確認できれば証明書の発行を始める */
export const POST = api<{ orgId: string; siteId: string; domainId: string }>(
  async (_req, { orgId, siteId, domainId }) => {
    const ctx = await requireOrg(orgId, 'site.publish');
    await rateLimit(`domain-verify:${domainId}`, 60, 3600);
    return verifyDomain(ctx, siteId, domainId);
  },
);
