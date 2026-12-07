import type { Metadata } from 'next';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { listAssets } from '@/server/services/assets';
import { getDraft } from '@/server/services/sites';
import { Studio } from './Studio';

export const metadata: Metadata = { title: '制作スタジオ' };

export default async function StudioPage({
  params,
}: {
  params: Promise<{ orgSlug: string; siteId: string }>;
}) {
  const { orgSlug, siteId } = await params;
  const { my, ctx } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}`);
  const draft = await orNotFound(getDraft(ctx, siteId));
  const assets = await listAssets(ctx);
  return (
    <main className="adm-main adm-main--wide">
      <Studio
        orgId={my.org.id}
        orgSlug={orgSlug}
        siteId={siteId}
        canEdit={can(my.role, 'site.edit')}
        initial={{
          site: { id: draft.site.id, name: draft.site.name },
          revision: { id: draft.revision.id, number: draft.revision.number },
          document: draft.document,
          migratedFrom: draft.migratedFrom,
        }}
        illustrativeAssetIds={assets
          .filter((a) => a.asset.rights === 'generic')
          .map((a) => a.asset.id)}
      />
    </main>
  );
}
