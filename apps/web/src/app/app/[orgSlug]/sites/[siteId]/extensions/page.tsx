import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { loadEntitlements, missingFeature } from '@/server/billing/entitlements';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { inOrg } from '@/server/services/context';
import { listInstallations } from '@/server/services/extensions';
import { getSite } from '@/server/services/sites';
import { ArchivedPage } from '../ArchivedPage';
import { SiteHead } from '../SiteHead';
import { ExtensionsClient, ExtensionTies } from './ExtensionsClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('extend.extensions.title') };
}

export default async function SiteExtensionsPage({
  params,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}/extensions`);
  const { t, dt } = await getT(user);
  const site = await orNotFound(getSite(ctx, siteId));
  const canManage = can(my.role, 'extensions.manage');
  if (site.archivedAt)
    return (
      <ArchivedPage t={t} dt={dt} my={my} site={site}>
        <ExtensionTies
          base={`/api/v1/orgs/${my.org.id}/sites/${siteId}`}
          installations={(await listInstallations(ctx, siteId)).map((i) => ({
            id: i.id,
            slug: i.extension.slug,
            name: i.extension.name,
            official: i.extension.official,
            version: i.version.version,
            effective: i.effective,
          }))}
          canManage={canManage}
        />
      </ArchivedPage>
    );
  const entitlements = await inOrg(ctx, (tx) => loadEntitlements(tx, ctx.orgId));
  return (
    <main className="adm-main">
      <SiteHead t={t} dt={dt} orgSlug={orgSlug} site={site} lead={t('extend.extensions.lead')} />
      {!canManage && <p className="site-lead">{t('extend.extensions.readOnly')}</p>}
      <ExtensionsClient
        orgId={my.org.id}
        siteId={siteId}
        canManage={canManage}
        missing={missingFeature(entitlements, 'extensions')}
      />
    </main>
  );
}
