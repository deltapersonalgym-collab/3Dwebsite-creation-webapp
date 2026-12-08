import { api, readJson, requireOrg } from '@/server/http';
import { reviewFactAndSync } from '@/server/services/fact-sync';

/** 事業情報を確認・却下する。確認済みになると、本文との差から変更案を作る（許可された事実は自動で反映） */
export const POST = api<{ orgId: string; siteId: string; factId: string }>(
  async (req, { orgId, siteId, factId }) => {
    const ctx = await requireOrg(orgId, 'facts.verify');
    return reviewFactAndSync(ctx, siteId, factId, await readJson(req));
  },
);
