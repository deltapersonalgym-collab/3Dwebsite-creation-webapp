import { redirect } from 'next/navigation';
import { getDb } from '@/server/db/client';
import { pageUser } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';
import { getT } from '@/i18n/server';

export default async function AppIndex() {
  const user = await pageUser('/app');
  const orgs = await listMyOrgs(getDb(), user.id);
  if (orgs[0]) redirect(`/app/${orgs[0].org.slug}`);
  const { t } = await getT(user);
  return (
    <main className="adm-main">
      <p>{t('auth.noOrg')}</p>
    </main>
  );
}
