import { api, readJson, requireOrg } from '@/server/http';
import { deleteFact, updateFact } from '@/server/services/facts';

type P = { orgId: string; siteId: string; factId: string };

export const PATCH = api<P>(async (req, { orgId, siteId, factId }) => {
  const ctx = await requireOrg(orgId, 'site.edit');
  return { fact: await updateFact(ctx, siteId, factId, await readJson(req)) };
});

export const DELETE = api<P>(async (_req, { orgId, siteId, factId }) => {
  const ctx = await requireOrg(orgId, 'site.edit');
  await deleteFact(ctx, siteId, factId);
  return { ok: true };
});
