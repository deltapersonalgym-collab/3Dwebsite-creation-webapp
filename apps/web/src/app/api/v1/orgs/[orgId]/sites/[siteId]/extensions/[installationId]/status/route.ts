import type { NextRequest } from 'next/server';
import { api, readJson, requireOrg } from '@/server/http';
import { setInstallationStatus } from '@/server/services/extensions';

type P = { orgId: string; siteId: string; installationId: string };

/** 有効・無効を切り替える（無効の間はブロックを代替表示にし、イベントを送らない） */
export const PUT = api<P>(async (req: NextRequest, { orgId, siteId, installationId }) => {
  const ctx = await requireOrg(orgId, 'extensions.manage');
  return {
    installation: await setInstallationStatus(ctx, siteId, installationId, await readJson(req)),
  };
});
