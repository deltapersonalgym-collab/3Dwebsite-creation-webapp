import type { Metadata } from 'next';
import Link from 'next/link';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { loadEntitlements, missingFeature } from '@/server/billing/entitlements';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { inOrg } from '@/server/services/context';
import { getSite } from '@/server/services/sites';
import { ExtensionsClient } from './ExtensionsClient';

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
  const { t } = await getT(user);
  const site = await orNotFound(getSite(ctx, siteId));
  const entitlements = await inOrg(ctx, (tx) => loadEntitlements(tx, ctx.orgId));
  const canManage = can(my.role, 'extensions.manage');
  return (
    <main className="adm-main adm-stack">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h1 className="adm-h1" style={{ margin: 0 }}>
          {t('extend.extensions.heading', { site: site.name })}
        </h1>
        <Link className="adm-btn" href={`/app/${orgSlug}/sites/${siteId}`}>
          {t('extend.shared.toStudio')}
        </Link>
      </div>
      <p className="adm-muted">{t('extend.extensions.lead')}</p>
      {!canManage && (
        <div role="note" className="adm-alert adm-alert--warn">
          {t('extend.extensions.readOnly')}
        </div>
      )}
      <ExtensionsClient
        orgId={my.org.id}
        siteId={siteId}
        canManage={canManage}
        missing={missingFeature(entitlements, 'extensions')}
      />
    </main>
  );
}
