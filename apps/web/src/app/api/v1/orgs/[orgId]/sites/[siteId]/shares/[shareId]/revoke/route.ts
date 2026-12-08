import { api, requireOrg } from '@/server/http';
import { revokeShare } from '@/server/services/shares';

/** 限定共有を取り消す（次の表示から見られなくなる） */
export const POST = api<{ orgId: string; siteId: string; shareId: string }>(
  async (_req, { orgId, siteId, shareId }) => {
    const ctx = await requireOrg(orgId, 'site.edit');
    return { share: await revokeShare(ctx, siteId, shareId) };
  },
);
