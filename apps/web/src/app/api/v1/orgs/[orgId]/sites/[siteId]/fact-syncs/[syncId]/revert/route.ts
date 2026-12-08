import { api, requireOrg } from '@/server/http';
import { revertFactSync } from '@/server/services/fact-sync';

/** 反映を取り消す（下書きの版を取り消し、反映で公開した版が配信中なら反映前の公開版へ戻す） */
export const POST = api<{ orgId: string; siteId: string; syncId: string }>(
  async (_req, { orgId, siteId, syncId }) => {
    const ctx = await requireOrg(orgId, 'site.approve');
    return { sync: await revertFactSync(ctx, siteId, syncId) };
  },
);
