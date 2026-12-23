import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { getSite } from '@/server/services/sites';
import { SiteHead } from '../SiteHead';
import { FormsClient } from './FormsClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('content.forms.title') };
}

export default async function FormsPage({
  params,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}/forms`);
  const { t, dt } = await getT(user);
  const site = await orNotFound(getSite(ctx, siteId));
  return (
    <main className="adm-main">
      <SiteHead t={t} dt={dt} orgSlug={orgSlug} site={site} lead={t('content.forms.lead')} />
      {can(my.role, 'forms.view') ? (
        <FormsClient
          orgId={my.org.id}
          orgSlug={orgSlug}
          siteId={siteId}
          canManage={can(my.role, 'forms.manage')}
          archived={!!site.archivedAt}
          me={user.emailVerifiedAt ? user.email : null}
        />
      ) : (
        <p className="adm-empty">{t('content.forms.noPermission')}</p>
      )}
    </main>
  );
}
