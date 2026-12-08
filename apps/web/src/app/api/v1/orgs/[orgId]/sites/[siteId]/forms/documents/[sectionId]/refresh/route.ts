import { api, requireOrg } from '@/server/http';
import { refreshFormDocument } from '@/server/services/forms';

/** 資料請求で送る資料を、素材の最新版に差し替える */
export const POST = api<{ orgId: string; siteId: string; sectionId: string }>(
  async (_req, { orgId, siteId, sectionId }) => {
    const ctx = await requireOrg(orgId, 'forms.manage');
    return { settings: await refreshFormDocument(ctx, siteId, sectionId) };
  },
);
