import type { NextRequest } from 'next/server';
import { api, readJson, requireOrg } from '@/server/http';
import { changeInstallationVersion } from '@/server/services/extensions';

type P = { orgId: string; siteId: string; installationId: string };

/** 版を更新する・前の版に戻す（権限が変わる場合は同意が必要） */
export const PUT = api<P>(async (req: NextRequest, { orgId, siteId, installationId }) => {
  const ctx = await requireOrg(orgId, 'extensions.manage');
  return {
    installation: await changeInstallationVersion(ctx, siteId, installationId, await readJson(req)),
  };
});
