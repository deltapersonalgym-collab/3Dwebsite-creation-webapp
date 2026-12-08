import { api, requireOrg } from '@/server/http';
import { cancelPublication } from '@/server/services/publications';

/** 処理中の公開を中止する（配信中の公開版は変わらない）。完了済みはそのまま返す */
export const POST = api<{ orgId: string; siteId: string; publicationId: string }>(
  async (_req, { orgId, siteId, publicationId }) => {
    const ctx = await requireOrg(orgId, 'site.publish');
    return { publication: await cancelPublication(ctx, siteId, publicationId) };
  },
);
