import { redirect } from 'next/navigation';
import { DocumentLink } from '@/components/DocumentLink';
import { getT } from '@/i18n/server';
import { getDb } from '@/server/db/client';
import { pageUser } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';
import { AccountShell } from './account/AccountShell';

export default async function AppIndex() {
  const user = await pageUser('/app');
  const orgs = await listMyOrgs(getDb(), user.id);
  if (orgs[0]) redirect(`/app/${orgs[0].org.slug}`);
  const { t } = await getT(user);
  return (
    <AccountShell user={user} orgs={orgs} title={t('auth.noOrg')}>
      <div className="adm-stack">
        <p>{t('auth.noOrgLead')}</p>
        <DocumentLink className="adm-btn" href="/app/account">
          {t('auth.openAccount')}
        </DocumentLink>
      </div>
    </AccountShell>
  );
}
