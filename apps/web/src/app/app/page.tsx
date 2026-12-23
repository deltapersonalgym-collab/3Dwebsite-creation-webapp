import { redirect } from 'next/navigation';
import { DocumentLink } from '@/components/DocumentLink';
import { getT } from '@/i18n/server';
import { planChoice, withChoice } from '@/lib/plan-choice';
import { can } from '@/server/authz';
import { getDb } from '@/server/db/client';
import { pageUser } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';
import { AccountShell } from './account/AccountShell';

/**
 * The start page of the first organization. With a plan from the pricing page, its billing page: of the
 * organization where the person decides about that, if there is one.
 */
export default async function AppIndex({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string | string[]; every?: string | string[] }>;
}) {
  const chosen = planChoice(await searchParams);
  const user = await pageUser(chosen ? withChoice('/app', chosen) : '/app');
  const orgs = await listMyOrgs(getDb(), user.id);
  if (orgs[0]) {
    if (!chosen) redirect(`/app/${orgs[0].org.slug}`);
    const { org } = orgs.find((o) => can(o.role, 'billing.manage')) ?? orgs[0];
    redirect(withChoice(`/app/${org.slug}/billing`, chosen));
  }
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
