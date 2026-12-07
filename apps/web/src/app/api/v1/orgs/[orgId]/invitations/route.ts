import { api, readJson, requireOrg } from '@/server/http';
import { inviteMember } from '@/server/services/members';

export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'members.manage');
  const { invitation } = await inviteMember(ctx, await readJson(req));
  // 招待トークンはメールでのみ渡す（応答には含めない）
  return {
    invitation: {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
    },
  };
});
