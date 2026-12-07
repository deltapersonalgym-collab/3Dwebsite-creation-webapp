import type { Metadata } from 'next';
import { can, ROLE_LABELS } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { listMembers } from '@/server/services/members';
import { MembersClient } from './MembersClient';

export const metadata: Metadata = { title: 'メンバー' };

export default async function MembersPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/members`);
  const { members, invitations } = await listMembers(ctx);
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">メンバー</h1>
      <MembersClient
        orgId={my.org.id}
        meId={user.id}
        canManage={can(my.role, 'members.manage')}
        isOwner={my.role === 'owner'}
        roleLabels={ROLE_LABELS}
        members={members.map((m) => ({ ...m, joinedAt: m.joinedAt.toISOString() }))}
        invitations={invitations.map((i) => ({
          ...i,
          expiresAt: i.expiresAt.toISOString(),
          createdAt: i.createdAt.toISOString(),
        }))}
      />
    </main>
  );
}
