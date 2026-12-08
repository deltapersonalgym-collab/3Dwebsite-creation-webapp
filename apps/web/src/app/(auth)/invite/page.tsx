import { redirect } from 'next/navigation';
import { currentUser } from '@/server/http';
import { getT } from '@/i18n/server';
import { AcceptInvite } from './AcceptInvite';

export default async function InvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token = '' } = await searchParams;
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/invite?token=${token}`)}`);
  const { t } = await getT(user);
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">{t('auth.invite.title')}</h1>
      <p className="adm-muted">{t('auth.invite.joinAs', { email: user.email })}</p>
      <AcceptInvite token={token} />
    </div>
  );
}
