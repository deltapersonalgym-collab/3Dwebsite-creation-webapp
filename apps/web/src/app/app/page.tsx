import { redirect } from 'next/navigation';
import { DocumentLink } from '@/components/DocumentLink';
import { getT } from '@/i18n/server';
import { MAKE_SITE } from '@/lib/brief';
import { TAKE_WORK } from '@/lib/kept-work';
import { planChoice, withChoice } from '@/lib/plan-choice';
import { can } from '@/server/authz';
import { getDb } from '@/server/db/client';
import { pageUser } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';
import { AccountShell } from './account/AccountShell';

/**
 * The start page of the first organization. Whoever comes with a purpose gets to the page for it, in an
 * organization where they may do it, if there is one: with a plan from the pricing page to the billing page,
 * with a site made without an account (`?new=1`) or a request for one (`?brief=1`) to the page that creates sites.
 */
export default async function AppIndex({
  searchParams,
}: {
  searchParams: Promise<Record<'plan' | 'every' | 'new' | 'brief', string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const chosen = planChoice(query);
  const make = !chosen && query.brief === '1';
  const create = make || (!chosen && query.new === '1');
  const user = await pageUser(
    chosen ? withChoice('/app', chosen) : make ? MAKE_SITE : create ? TAKE_WORK : '/app',
  );
  const orgs = await listMyOrgs(getDb(), user.id);
  const [first] = orgs;
  if (first && chosen) {
    const { org } = orgs.find((o) => can(o.role, 'billing.manage')) ?? first;
    redirect(withChoice(`/app/${org.slug}/billing`, chosen));
  }
  if (first && !create) redirect(`/app/${first.org.slug}`);
  const able = orgs.find((o) => can(o.role, 'site.create'));
  if (able) redirect(`/app/${able.org.slug}/new${make ? '?brief=1' : ''}`);
  const { t } = await getT(user);
  if (first)
    return (
      <AccountShell user={user} orgs={orgs} title={t('sites.create.kept.heading')}>
        <p>{t('sites.create.kept.noRole')}</p>
      </AccountShell>
    );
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
