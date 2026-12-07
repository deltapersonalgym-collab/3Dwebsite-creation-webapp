import { api, requireOrg } from '@/server/http';
import { revokeInvitation } from '@/server/services/members';

export const DELETE = api<{ orgId: string; invitationId: string }>(
  async (_req, { orgId, invitationId }) => {
    const ctx = await requireOrg(orgId, 'members.manage');
    await revokeInvitation(ctx, invitationId);
    return { ok: true };
  },
);
