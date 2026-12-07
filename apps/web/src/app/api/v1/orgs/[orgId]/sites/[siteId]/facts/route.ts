import { api, readJson, requireOrg } from '@/server/http';
import { getDraft } from '@/server/services/sites';
import { createFact, factUsage, listFacts } from '@/server/services/facts';

type P = { orgId: string; siteId: string };

/** 事業情報の一覧と、各項目を参照しているページ */
export const GET = api<P>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const [facts, draft] = await Promise.all([listFacts(ctx, siteId), getDraft(ctx, siteId)]);
  const usage = factUsage(draft.document);
  return { facts: facts.map((f) => ({ ...f, usedBy: usage.get(f.key) ?? [] })) };
});

export const POST = api<P>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.edit');
  return { fact: await createFact(ctx, siteId, await readJson(req)) };
});
