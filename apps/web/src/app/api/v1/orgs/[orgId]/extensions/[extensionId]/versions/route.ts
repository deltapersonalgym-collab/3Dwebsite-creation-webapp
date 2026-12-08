import type { NextRequest } from 'next/server';
import { api, readJson, requireOrg } from '@/server/http';
import { submitExtensionVersion } from '@/server/services/extensions';

/** 新しい版を審査に出す */
export const POST = api<{ orgId: string; extensionId: string }>(
  async (req: NextRequest, { orgId, extensionId }) => {
    const ctx = await requireOrg(orgId, 'extensions.develop');
    return { version: await submitExtensionVersion(ctx, extensionId, await readJson(req)) };
  },
);
