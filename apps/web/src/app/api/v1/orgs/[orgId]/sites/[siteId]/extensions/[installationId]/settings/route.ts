import type { NextRequest } from 'next/server';
import { api, readJson, requireOrg } from '@/server/http';
import { updateInstallationSettings } from '@/server/services/extensions';

type P = { orgId: string; siteId: string; installationId: string };

/** 設定を変える（秘密の値は空のまま送ると今の値を保つ） */
export const PUT = api<P>(async (req: NextRequest, { orgId, siteId, installationId }) => {
  const ctx = await requireOrg(orgId, 'extensions.manage');
  return {
    installation: await updateInstallationSettings(
      ctx,
      siteId,
      installationId,
      await readJson(req),
    ),
  };
});
