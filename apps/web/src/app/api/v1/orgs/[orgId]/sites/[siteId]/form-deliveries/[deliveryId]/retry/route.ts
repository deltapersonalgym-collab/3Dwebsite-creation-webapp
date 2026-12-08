import { api, requireOrg } from '@/server/http';
import { retryDelivery } from '@/server/services/forms';

/** 失敗した配送（通知メール・CRM・資料）を送り直す */
export const POST = api<{ orgId: string; siteId: string; deliveryId: string }>(
  async (_req, { orgId, siteId, deliveryId }) => {
    const ctx = await requireOrg(orgId, 'forms.manage');
    return { status: await retryDelivery(ctx, siteId, deliveryId) };
  },
);
