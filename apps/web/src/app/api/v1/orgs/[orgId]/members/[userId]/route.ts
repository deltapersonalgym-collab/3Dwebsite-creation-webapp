import { api, readJson, requireOrg } from '@/server/http';
import { changeMemberRole, removeMember } from '@/server/services/members';

type P = { orgId: string; userId: string };

export const PATCH = api<P>(async (req, { orgId, userId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  const { role } = (await readJson(req)) as { role?: unknown };
  await changeMemberRole(ctx, userId, role);
  return { ok: true };
});

export const DELETE = api<P>(async (_req, { orgId, userId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  await removeMember(ctx, userId);
  return { ok: true };
});
