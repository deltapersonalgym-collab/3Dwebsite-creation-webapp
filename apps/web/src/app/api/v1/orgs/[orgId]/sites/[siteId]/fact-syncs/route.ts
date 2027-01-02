import { api, requestUiLocale, requireOrg } from '@/server/http';
import { inLanguage } from '@/server/i18n-errors';
import { listFactSyncs } from '@/server/services/fact-sync';

/** 事業情報の変更案（新しい順）と自動反映の設定 */
export const GET = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const locale = await requestUiLocale(req);
  const { syncs, ...rest } = await listFactSyncs(ctx, siteId);
  return { ...rest, syncs: syncs.map((s) => inLanguage(locale, s)) };
});
