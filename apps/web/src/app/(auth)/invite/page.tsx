import { redirect } from 'next/navigation';
import { DocumentLink } from '@/components/DocumentLink';
import { getT } from '@/i18n/server';
import { getDb } from '@/server/db/client';
import { currentUser } from '@/server/http';
import { openInvitation } from '@/server/services/members';
import { AcceptInvite, OtherAccount } from './AcceptInvite';

export default async function InvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token = '' } = await searchParams;
  const user = await currentUser();
  const here = `/invite?token=${token}`;
  if (!user) redirect(`/login?next=${encodeURIComponent(here)}`);
  const { t } = await getT(user);
  const invitation = await openInvitation(getDb(), token);
  if (!invitation)
    return (
      <div className="adm-card adm-stack">
        <h1 className="adm-h1">{t('auth.invite.invalid')}</h1>
        <p>{t('auth.invite.invalidLead')}</p>
        <DocumentLink className="adm-btn" href="/app">
          {t('auth.invite.toApp')}
        </DocumentLink>
      </div>
    );
  if (invitation.email !== user.email)
    return (
      <div className="adm-card adm-stack">
        <h1 className="adm-h1">{t('auth.invite.otherAccount')}</h1>
        <p>{t('auth.invite.otherAccountLead', { email: user.email })}</p>
        <OtherAccount here={here} />
      </div>
    );
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">{t('auth.invite.title', { org: invitation.orgName })}</h1>
      <p>
        {t('auth.invite.joinAs', {
          role: t(`org.members.roles.${invitation.role}`),
          email: user.email,
        })}
      </p>
      <AcceptInvite token={token} />
    </div>
  );
}
