import { api, requireOrg } from '@/server/http';
import { removeDomain } from '@/server/services/domains';

/** ドメインを外す（すぐに配信しなくなる） */
export const DELETE = api<{ orgId: string; siteId: string; domainId: string }>(
  async (_req, { orgId, siteId, domainId }) => {
    const ctx = await requireOrg(orgId, 'site.publish');
    return removeDomain(ctx, siteId, domainId);
  },
);
