import { api, requireOrg } from '@/server/http';
import { deleteSubmission } from '@/server/services/forms';

/** 受信を削除する（本人からの削除依頼など） */
export const DELETE = api<{ orgId: string; siteId: string; submissionId: string }>(
  async (_req, { orgId, siteId, submissionId }) => {
    const ctx = await requireOrg(orgId, 'forms.manage');
    await deleteSubmission(ctx, siteId, submissionId);
    return { ok: true };
  },
);
