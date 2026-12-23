import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { getSite } from '@/server/services/sites';
import { SiteHead } from '../SiteHead';
import { InsightsClient } from './InsightsClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('extend.insights.title') };
}

export default async function InsightsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
  searchParams: Promise<{ search?: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { search } = await searchParams;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}/insights`);
  const { t, dt } = await getT(user);
  const site = await orNotFound(getSite(ctx, siteId));
  return (
    <main className="adm-main">
      <SiteHead t={t} dt={dt} orgSlug={orgSlug} site={site} lead={t('extend.insights.lead')} />
      <InsightsClient
        orgId={my.org.id}
        orgSlug={orgSlug}
        siteId={siteId}
        canManage={can(my.role, 'analytics.manage')}
        canEdit={can(my.role, 'site.edit')}
        archived={!!site.archivedAt}
        searchResult={search ?? null}
      />
    </main>
  );
}
