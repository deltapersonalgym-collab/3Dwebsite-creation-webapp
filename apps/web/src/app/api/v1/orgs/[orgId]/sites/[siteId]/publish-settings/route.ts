import { api, requireOrg } from '@/server/http';
import { getPublishSettings } from '@/server/services/domains';

/** 公開先の設定（サブドメイン・独自ドメインと DNS の設定案内・証明書の方式） */
export const GET = api<{ orgId: string; siteId: string }>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return getPublishSettings(ctx, siteId);
});
