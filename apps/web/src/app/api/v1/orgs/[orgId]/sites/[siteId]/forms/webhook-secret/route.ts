import { api, requireOrg } from '@/server/http';
import { rotateWebhookSecret } from '@/server/services/forms';

/** CRM 連携の署名用の鍵を作り直す（新しい鍵はこの応答でだけ返す） */
export const POST = api<{ orgId: string; siteId: string }>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'forms.manage');
  return rotateWebhookSecret(ctx, siteId);
});
