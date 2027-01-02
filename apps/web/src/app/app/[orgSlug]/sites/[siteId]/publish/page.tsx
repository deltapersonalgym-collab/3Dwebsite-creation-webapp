import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { loadEntitlements, missingFeature } from '@/server/billing/entitlements';
import { orNotFound, pageOrg } from '@/server/page-auth';
import { inOrg } from '@/server/services/context';
import { connectedDomains } from '@/server/services/domains';
import { listShares } from '@/server/services/shares';
import { getSite } from '@/server/services/sites';
import { ArchivedPage } from '../ArchivedPage';
import { SiteHead } from '../SiteHead';
import { PublicTies } from './PublicTies';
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
  const { t, dt } = await getT(user);
  const site = await orNotFound(getSite(ctx, siteId));
  if (site.archivedAt) {
    const [domains, shares] = await Promise.all([
      connectedDomains(ctx, siteId),
      listShares(ctx, siteId),
    ]);
    return (
      <ArchivedPage t={t} dt={dt} my={my} site={site}>
        <PublicTies
          base={`/api/v1/orgs/${my.org.id}/sites/${siteId}`}
          domains={domains}
          shares={shares
            .filter((s) => s.active)
            .map(({ id, label, emails, expiresAt }) => ({
              id,
              label,
              emails,
              expiresAt: expiresAt.toISOString(),
            }))}
          canPublish={can(my.role, 'site.publish')}
          canEdit={can(my.role, 'site.edit')}
        />
      </ArchivedPage>
    );
  }
  const entitlements = await inOrg(ctx, (tx) => loadEntitlements(tx, ctx.orgId));
  return (
    <main className="adm-main">
      <SiteHead
        t={t}
        dt={dt}
        orgSlug={orgSlug}
        site={site}
        lead={t(site.suspendedAt ? 'publish.stopped.lead' : 'publish.page.lead')}
      />
      <PublishClient
        orgId={my.org.id}
        orgSlug={orgSlug}
        siteId={siteId}
        stopped={
          site.suspendedAt && {
            at: site.suspendedAt.toISOString(),
            reason: site.suspendedReason ?? '',
          }
        }
        canPublish={can(my.role, 'site.publish')}
        canEdit={can(my.role, 'site.edit')}
        canApprove={can(my.role, 'site.approve')}
        meId={user.id}
        badge={missingFeature(entitlements, 'removeBadge')}
      />
    </main>
  );
}
