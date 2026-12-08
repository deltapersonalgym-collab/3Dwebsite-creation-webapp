import type { NextRequest } from 'next/server';
import { api, readJson, requireOrg } from '@/server/http';
import { listDeveloperExtensions, registerExtension } from '@/server/services/extensions';

/** この組織が開発した拡張 */
export const GET = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'extensions.develop');
  return { extensions: await listDeveloperExtensions(ctx) };
});

/** 拡張を登録して最初の版を審査に出す（秘密鍵はこの応答でだけ返す） */
export const POST = api<{ orgId: string }>(async (req: NextRequest, { orgId }) => {
  const ctx = await requireOrg(orgId, 'extensions.develop');
  return registerExtension(ctx, await readJson(req));
});
