import type { Metadata } from 'next';
import Link from 'next/link';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { getSite } from '@/server/services/sites';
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
  const { t } = await getT(user);
  const site = await orNotFound(getSite(ctx, siteId));
  return (
    <main className="adm-main adm-stack">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h1 className="adm-h1" style={{ margin: 0 }}>
          {t('extend.insights.heading', { site: site.name })}
        </h1>
        <Link className="adm-btn" href={`/app/${orgSlug}/sites/${siteId}`}>
          {t('extend.shared.toStudio')}
        </Link>
      </div>
      <p className="adm-muted">{t('extend.insights.lead')}</p>
      <InsightsClient
        orgId={my.org.id}
        orgSlug={orgSlug}
        siteId={siteId}
        canManage={can(my.role, 'analytics.manage')}
        canEdit={can(my.role, 'site.edit')}
        searchResult={search ?? null}
      />
    </main>
  );
}
