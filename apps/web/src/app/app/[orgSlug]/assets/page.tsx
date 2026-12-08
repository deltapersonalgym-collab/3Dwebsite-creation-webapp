import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { listAssets, RIGHTS_LABELS } from '@/server/services/assets';
import { AssetsClient } from './AssetsClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('content.assets.title') };
}

type Rights = keyof typeof RIGHTS_LABELS;

export default async function AssetsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/assets`);
  const { t } = await getT(user);
  const rows = await listAssets(ctx);
  const rightsLabels = Object.fromEntries(
    (Object.keys(RIGHTS_LABELS) as Rights[]).map((r) => [r, t(`content.assets.rights.${r}`)]),
  ) as Record<Rights, string>;
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">{t('content.assets.title')}</h1>
      <p className="adm-muted">{t('content.assets.lead')}</p>
      <AssetsClient
        orgId={my.org.id}
        canUpload={can(my.role, 'asset.upload')}
        rightsLabels={rightsLabels}
        assets={rows.map(({ asset, version }) => ({
          id: asset.id,
          name: asset.name,
          kind: asset.kind,
          rights: asset.rights,
          source: asset.source,
          credit: asset.credit,
          usageTerms: asset.usageTerms,
          currentVersion: asset.currentVersion,
          contentType: version.contentType,
          size: version.size,
          width: version.width,
          height: version.height,
        }))}
      />
    </main>
  );
}
