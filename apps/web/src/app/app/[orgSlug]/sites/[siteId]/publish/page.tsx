import type { Metadata } from 'next';
import Link from 'next/link';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { loadEntitlements, missingFeature } from '@/server/billing/entitlements';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { inOrg } from '@/server/services/context';
import { getSite } from '@/server/services/sites';
import { PublishClient } from './PublishClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('publish.page.title') };
}

export default async function PublishPage({
  params,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}/publish`);
  const { t } = await getT(user);
  const site = await orNotFound(getSite(ctx, siteId));
  const entitlements = await inOrg(ctx, (tx) => loadEntitlements(tx, ctx.orgId));
  return (
    <main className="adm-main adm-stack">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h1 className="adm-h1" style={{ margin: 0 }}>
          {t('publish.page.heading', { name: site.name })}
        </h1>
        <Link className="adm-btn" href={`/app/${orgSlug}/sites/${siteId}`}>
          {t('publish.page.toStudio')}
        </Link>
      </div>
      <p className="adm-muted">{t('publish.page.lead')}</p>
      <PublishClient
        orgId={my.org.id}
        siteId={siteId}
        canPublish={can(my.role, 'site.publish')}
        canEdit={can(my.role, 'site.edit')}
        canApprove={can(my.role, 'site.approve')}
        meId={user.id}
        badge={missingFeature(entitlements, 'removeBadge')}
      />
    </main>
  );
}
