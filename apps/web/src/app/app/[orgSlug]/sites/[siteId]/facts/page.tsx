import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { hasAi } from '@/server/config';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { FACT_CATEGORY_LABELS } from '@/server/services/facts';
import { getSite } from '@/server/services/sites';
import { ArchivedPage } from '../ArchivedPage';
import { SiteHead } from '../SiteHead';
import { FactsClient } from './FactsClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('content.facts.title') };
}

type FactCategory = keyof typeof FACT_CATEGORY_LABELS;

export default async function FactsPage({
  params,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}/facts`);
  const { t, dt } = await getT(user);
  const site = await orNotFound(getSite(ctx, siteId));
  if (site.archivedAt) return <ArchivedPage t={t} dt={dt} my={my} site={site} />;
  const categoryLabels = Object.fromEntries(
    (Object.keys(FACT_CATEGORY_LABELS) as FactCategory[]).map((c) => [
      c,
      t(`content.facts.category.${c}`),
    ]),
  ) as Record<FactCategory, string>;
  return (
    <main className="adm-main">
      <SiteHead t={t} dt={dt} orgSlug={orgSlug} site={site} lead={t('content.facts.lead')} />
      <FactsClient
        orgId={my.org.id}
        siteId={siteId}
        ai={hasAi()}
        canEdit={can(my.role, 'site.edit')}
        canVerify={can(my.role, 'facts.verify')}
        canApprove={can(my.role, 'site.approve')}
        canPublish={can(my.role, 'site.publish')}
        categoryLabels={categoryLabels}
      />
    </main>
  );
}
