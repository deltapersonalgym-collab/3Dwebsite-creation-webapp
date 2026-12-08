import { api, readJson, requireOrg } from '@/server/http';
import { applyProposal } from '@/server/services/insights';

/**
 * 改善案を下書きに適用する。本文: { proposalId, days, baseRevisionId, title?, description? }
 * （title・description は検索結果の見せ方の案で、利用者が書き換えた文面）
 */
export const POST = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.edit');
  const r = await applyProposal(ctx, siteId, await readJson(req));
  return { revision: r.revision, proposal: { id: r.proposal.id, title: r.proposal.title } };
});
