import { api, requireOrg } from '@/server/http';
import { listRevisions } from '@/server/services/sites';

export const GET = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const before = Number(req.nextUrl.searchParams.get('before') ?? '') || undefined;
  return listRevisions(ctx, siteId, { beforeNumber: before });
});
