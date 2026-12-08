import { api, requireOrg } from '@/server/http';
import { uninstallExtension } from '@/server/services/extensions';

type P = { orgId: string; siteId: string; installationId: string };

/** 拡張を削除する（設定と秘密の値を消す。拡張には削除を知らせる） */
export const DELETE = api<P>(async (_req, { orgId, siteId, installationId }) => {
  const ctx = await requireOrg(orgId, 'extensions.manage');
  return uninstallExtension(ctx, siteId, installationId);
});
