import type { Metadata } from 'next';
import Link from 'next/link';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { getSite } from '@/server/services/sites';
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
  const { t } = await getT(user);
  const site = await orNotFound(getSite(ctx, siteId));
  const canView = can(my.role, 'forms.view');
  return (
    <main className="adm-main adm-stack">
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h1 className="adm-h1" style={{ margin: 0 }}>
          {t('content.forms.heading', { site: site.name })}
        </h1>
        <Link className="adm-btn" href={`/app/${orgSlug}/sites/${siteId}`}>
          {t('content.shared.toStudio')}
        </Link>
      </div>
      <p className="adm-muted">{t('content.forms.lead')}</p>
      {canView ? (
        <FormsClient
          orgId={my.org.id}
          orgSlug={orgSlug}
          siteId={siteId}
          canManage={can(my.role, 'forms.manage')}
        />
      ) : (
        <div role="alert" className="adm-alert adm-alert--warn">
          {t('content.forms.noPermission')}
        </div>
      )}
    </main>
  );
}
