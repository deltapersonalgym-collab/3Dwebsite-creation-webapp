import type { Metadata } from 'next';
import { cache } from 'react';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { hasAi } from '@/server/config';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { listAssets } from '@/server/services/assets';
import { listInstallations } from '@/server/services/extensions';
import { getDraft } from '@/server/services/sites';
import { ArchivedPage } from './ArchivedPage';
import { Studio } from './Studio';

interface Props {
  params: Promise<{ orgSlug: string; siteId: string }>;
}

/** Read once per request, for the title and for the page */
const open = cache(async (orgSlug: string, siteId: string) => {
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}/sites/${siteId}`);
  return { my, ctx, user, draft: await orNotFound(getDraft(ctx, siteId)) };
});

/** The name of the site tells the tabs of several sites apart */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orgSlug, siteId } = await params;
  return { title: (await open(orgSlug, siteId)).draft.site.name };
}

export default async function StudioPage({ params }: Props) {
  const { orgSlug, siteId } = await params;
  const { my, ctx, user, draft } = await open(orgSlug, siteId);
  if (draft.site.archivedAt) {
    const { t, dt } = await getT(user);
    return <ArchivedPage t={t} dt={dt} my={my} site={draft.site} />;
  }
  const assets = await listAssets(ctx);
  const installations = await listInstallations(ctx, siteId);
  return (
    <main className="adm-main adm-main--wide">
      <Studio
        orgId={my.org.id}
        orgSlug={orgSlug}
        siteId={siteId}
        canEdit={can(my.role, 'site.edit')}
        ai={hasAi()}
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
