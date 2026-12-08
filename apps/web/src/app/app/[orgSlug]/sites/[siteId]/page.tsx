import type { Metadata } from 'next';
import { can } from '@/server/authz';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { listAssets } from '@/server/services/assets';
import { listInstallations } from '@/server/services/extensions';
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
  const installations = await listInstallations(ctx, siteId);
  return (
    <main className="adm-main adm-main--wide">
      <Studio
        orgId={my.org.id}
        orgSlug={orgSlug}
        siteId={siteId}
        canEdit={can(my.role, 'site.edit')}
        canManageBrand={can(my.role, 'brand.manage')}
        brandLocked={!!draft.site.brandLockedAt}
        initial={{
          site: { id: draft.site.id, name: draft.site.name },
          revision: { id: draft.revision.id, number: draft.revision.number },
          document: draft.document,
          migratedFrom: draft.migratedFrom,
        }}
        extensions={installations
          .filter((i) => i.blocks.length > 0)
          .map((i) => ({
            extensionId: i.extension.slug,
            name: i.extension.name,
            effective: i.effective,
            blocks: i.blocks,
          }))}
        illustrativeAssetIds={assets
          .filter((a) => a.asset.rights === 'generic')
          .map((a) => a.asset.id)}
      />
    </main>
  );
}
