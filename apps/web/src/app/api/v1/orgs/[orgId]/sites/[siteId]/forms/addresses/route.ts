import { api, readJson, requestUiLocale, requireOrg } from '@/server/http';
import { addRecipient } from '@/server/services/forms';

type P = { orgId: string; siteId: string };

/** Tells one more address about form messages. Body: { email }. Its owner is asked by mail unless it is a member's */
export const POST = api<P>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'forms.manage');
  return {
    settings: await addRecipient(ctx, siteId, await readJson(req), await requestUiLocale(req)),
  };
});
