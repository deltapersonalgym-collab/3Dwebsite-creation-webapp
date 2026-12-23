import { api, requestUiLocale, requireOrg } from '@/server/http';
import { askRecipient } from '@/server/services/forms';

type P = { orgId: string; siteId: string; addressId: string };

/** Asks the owner of an address by mail, again or for the first time */
export const POST = api<P>(async (req, { orgId, siteId, addressId }) => {
  const ctx = await requireOrg(orgId, 'forms.manage');
  return { settings: await askRecipient(ctx, siteId, addressId, await requestUiLocale(req)) };
});
