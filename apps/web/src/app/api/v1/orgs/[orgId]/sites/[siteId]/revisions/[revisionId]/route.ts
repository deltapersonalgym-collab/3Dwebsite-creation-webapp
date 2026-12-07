import { api, requireOrg } from '@/server/http';
import { compareRevisions, getRevision } from '@/server/services/sites';

type P = { orgId: string; siteId: string; revisionId: string };

/** 版の内容と直前からの差分。?compareTo=<版ID> で任意の版との差分。 */
export const GET = api<P>(async (req, { orgId, siteId, revisionId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const compareTo = req.nextUrl.searchParams.get('compareTo');
  if (compareTo) return compareRevisions(ctx, siteId, compareTo, revisionId);
  return getRevision(ctx, siteId, revisionId);
});
