import type { NextRequest } from 'next/server';
import { api, readJson, requireOrg } from '@/server/http';
import { installExtension, listInstallations } from '@/server/services/extensions';

/** 導入済みの拡張（状態・更新・配送の記録） */
export const GET = api<{ orgId: string; siteId: string }>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  return { installations: await listInstallations(ctx, siteId) };
});

/** 拡張を導入する（権限への同意が必要） */
export const POST = api<{ orgId: string; siteId: string }>(
  async (req: NextRequest, { orgId, siteId }) => {
    const ctx = await requireOrg(orgId, 'extensions.manage');
    return { installation: await installExtension(ctx, siteId, await readJson(req)) };
  },
);
