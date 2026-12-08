import { api, requireOrg } from '@/server/http';
import { applyProposal } from '@/server/services/ai';

/**
 * 部品単位の AI 編集の提案を適用する（手動の編集と同じ保存の経路で新しい版にする）。
 * 依頼の後に同じ箇所が変更されていれば 409 ai_stale（手動の変更を上書きしない）。
 */
export const POST = api<{ orgId: string; siteId: string; runId: string }>(
  async (_req, { orgId, siteId, runId }) => {
    const ctx = await requireOrg(orgId, 'site.edit');
    return applyProposal(ctx, siteId, runId);
  },
);
