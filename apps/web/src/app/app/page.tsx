import { redirect } from 'next/navigation';
import { can } from '@/server/authz';
import { getDb } from '@/server/db/client';
import { pageUser } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';
import { getT } from '@/i18n/server';

/** The start page of the first organization. `?new=1` leads to creating a site, for one made without an account. */
export default async function AppIndex({
  searchParams,
}: {
  searchParams: Promise<{ new?: string | string[] }>;
}) {
  const create = (await searchParams).new === '1';
  const user = await pageUser(create ? '/app?new=1' : '/app');
  const orgs = await listMyOrgs(getDb(), user.id);
  const [first] = orgs;
  if (first && !create) redirect(`/app/${first.org.slug}`);
  const able = orgs.find((o) => can(o.role, 'site.create'));
  if (able) redirect(`/app/${able.org.slug}/new`);
  const { t } = await getT(user);
  return (
    <main className="adm-main adm-stack">
      <p>{t(first ? 'sites.create.kept.noRole' : 'auth.noOrg')}</p>
      {first && (
        <a className="adm-btn" href={`/app/${first.org.slug}`}>
          {first.org.name}
        </a>
      )}
    </main>
  );
}
