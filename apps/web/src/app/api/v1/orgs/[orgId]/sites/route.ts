import { api, readJson, requireOrg } from '@/server/http';
import { createSite, listSites } from '@/server/services/sites';

export const GET = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return { sites: await listSites(ctx) };
});

export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'site.create');
  const { site, revision } = await createSite(ctx, await readJson(req));
  return { site, revisionId: revision.id };
});
