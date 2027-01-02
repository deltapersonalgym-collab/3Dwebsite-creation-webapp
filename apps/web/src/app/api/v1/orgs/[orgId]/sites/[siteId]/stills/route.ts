import { readBytesLimited } from '@/server/body-limit';
import { api, rateLimit, requireOrg } from '@/server/http';
import { missingStills, saveStill, STILL_MAX_BYTES } from '@/server/services/stills';

type P = { orgId: string; siteId: string };

/** Pictures of the 3D scenes that the draft (or ?revision=) lacks */
export const GET = api<P>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const revision = req.nextUrl.searchParams.get('revision') ?? undefined;
  return { missing: await missingStills(ctx, siteId, revision) };
});

/** One of these pictures, as the browser drew it: ?hash=, ?kind= and the file as the body */
export const PUT = api<P>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  await rateLimit(`stills:${ctx.userId}`, 600, 3600);
  const q = req.nextUrl.searchParams;
  const input = {
    revisionId: q.get('revision') ?? undefined,
    hash: q.get('hash'),
    kind: q.get('kind'),
  };
  return saveStill(ctx, siteId, input, await readBytesLimited(req, STILL_MAX_BYTES));
});
