import { api, requireOrg } from '@/server/http';
import { removeRecipient } from '@/server/services/forms';

type P = { orgId: string; siteId: string; addressId: string };

/** Stops telling an address about the form messages of this site */
export const DELETE = api<P>(async (_req, { orgId, siteId, addressId }) => {
  const ctx = await requireOrg(orgId, 'forms.manage');
  return { settings: await removeRecipient(ctx, siteId, addressId) };
});
