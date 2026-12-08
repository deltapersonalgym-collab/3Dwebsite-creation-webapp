import { api, requireOrg } from '@/server/http';
import { retryExtensionDelivery } from '@/server/services/extensions';

/** 失敗した拡張への配送を送り直す（同じイベントの id で送る） */
export const POST = api<{ orgId: string; siteId: string; deliveryId: string }>(
  async (_req, { orgId, siteId, deliveryId }) => {
    const ctx = await requireOrg(orgId, 'extensions.manage');
    return { status: await retryExtensionDelivery(ctx, siteId, deliveryId) };
  },
);
