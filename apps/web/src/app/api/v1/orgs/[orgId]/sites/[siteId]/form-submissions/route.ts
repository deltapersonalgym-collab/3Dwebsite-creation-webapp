import { api, requireOrg } from '@/server/http';
import { listSubmissions } from '@/server/services/forms';

/** フォームの受信一覧（新しい順）と配送の状況。?before=<ISO日時>&limit=<件数> */
export const GET = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'forms.view');
  const q = req.nextUrl.searchParams;
  return listSubmissions(ctx, siteId, {
    before: q.get('before'),
    limit: q.get('limit') ? Number(q.get('limit')) : undefined,
  });
});
