import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { can, ROLE_LABELS } from '@/server/authz';
import type { MemberRole } from '@/server/db/schema';
import { pageOrg } from '@/server/page-auth';
import { listMembers } from '@/server/services/members';
import { MembersClient } from './MembersClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('org.members.title') };
}

export default async function MembersPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/members`);
  const { t } = await getT(user);
  const { members, invitations } = await listMembers(ctx);
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">{t('org.members.title')}</h1>
      <MembersClient
        orgId={my.org.id}
        meId={user.id}
        canManage={can(my.role, 'members.manage')}
        isOwner={my.role === 'owner'}
        roles={Object.keys(ROLE_LABELS) as MemberRole[]}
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
