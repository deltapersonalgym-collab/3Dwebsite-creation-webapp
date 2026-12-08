import { api, requireOrg } from '@/server/http';
import { rotateExtensionSecret } from '@/server/services/extensions';

/** 秘密鍵を作り直す（前の鍵はすぐに使えなくなる。新しい鍵はこの応答でだけ返す） */
export const POST = api<{ orgId: string; extensionId: string }>(
  async (_req, { orgId, extensionId }) => {
    const ctx = await requireOrg(orgId, 'extensions.develop');
    return rotateExtensionSecret(ctx, extensionId);
  },
);
