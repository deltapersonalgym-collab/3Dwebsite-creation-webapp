import { api, requireOrg } from '@/server/http';
import { checkDraftForPublish } from '@/server/services/publications';

/** 現在の下書きの公開前検査（公開画面の事前確認） */
export const GET = api<{ orgId: string; siteId: string }>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return checkDraftForPublish(ctx, siteId);
});
