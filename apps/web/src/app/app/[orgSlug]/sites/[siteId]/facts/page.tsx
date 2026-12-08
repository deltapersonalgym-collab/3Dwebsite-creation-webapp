import type { Metadata } from 'next';
import Link from 'next/link';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { FACT_CATEGORY_LABELS } from '@/server/services/facts';
import { getSite } from '@/server/services/sites';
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
  const { t } = await getT(user);
  const site = await orNotFound(getSite(ctx, siteId));
  const categoryLabels = Object.fromEntries(
    (Object.keys(FACT_CATEGORY_LABELS) as FactCategory[]).map((c) => [
      c,
      t(`content.facts.category.${c}`),
    ]),
  ) as Record<FactCategory, string>;
  return (
    <main className="adm-main adm-stack">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h1 className="adm-h1" style={{ margin: 0 }}>
          {t('content.facts.heading', { site: site.name })}
        </h1>
        <Link className="adm-btn" href={`/app/${orgSlug}/sites/${siteId}`}>
          {t('content.shared.toStudio')}
        </Link>
      </div>
      <p className="adm-muted">{t('content.facts.lead')}</p>
      <FactsClient
        orgId={my.org.id}
        siteId={siteId}
        canEdit={can(my.role, 'site.edit')}
        canVerify={can(my.role, 'facts.verify')}
        canApprove={can(my.role, 'site.approve')}
        canPublish={can(my.role, 'site.publish')}
        categoryLabels={categoryLabels}
      />
    </main>
  );
}
