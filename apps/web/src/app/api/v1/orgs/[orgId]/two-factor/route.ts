import { api, readJson, requireOrg } from '@/server/http';
import { setTwoFactorPolicy } from '@/server/services/two-factor-policy';

/** Whether members need two-factor login, and from when (owners only) */
export const PUT = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.security');
  return setTwoFactorPolicy(ctx, await readJson(req));
});
