import type { Metadata } from 'next';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { listAssets, RIGHTS_LABELS } from '@/server/services/assets';
import { AssetsClient } from './AssetsClient';

export const metadata: Metadata = { title: '素材' };

export default async function AssetsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/assets`);
  const rows = await listAssets(ctx);
  return (
    <main className="adm-main adm-stack">
      <h1 className="adm-h1">素材</h1>
      <p className="adm-muted">
        素材ごとに権利・出典・利用条件と版を管理します。汎用素材は公開ページで「イメージ」と表示されます。
      </p>
      <AssetsClient
        orgId={my.org.id}
        canUpload={can(my.role, 'asset.upload')}
        rightsLabels={RIGHTS_LABELS}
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
