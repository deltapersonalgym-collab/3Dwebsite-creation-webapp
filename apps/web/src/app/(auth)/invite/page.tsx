import { redirect } from 'next/navigation';
import { currentUser } from '@/server/http';
import { AcceptInvite } from './AcceptInvite';

export default async function InvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token = '' } = await searchParams;
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/invite?token=${token}`)}`);
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">組織への招待</h1>
      <p className="adm-muted">{user.email} として参加します。</p>
      <AcceptInvite token={token} />
    </div>
  );
}
