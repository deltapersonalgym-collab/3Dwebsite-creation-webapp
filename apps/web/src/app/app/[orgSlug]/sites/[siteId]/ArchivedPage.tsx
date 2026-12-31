import type { ReactNode } from 'react';
import type { Translate } from '@/i18n/t';
import { can } from '@/server/authz';
import type { pageOrg } from '@/server/page-auth';
import { RestoreSite } from './RestoreSite';
import { SiteHead, type FormatDate } from './SiteHead';

/**
 * What the studio and the pages that change a site show while it is archived. Bookmarks and the tabs of colleagues
 * still lead there. What has come in stays readable: the pages of the inquiries and of the results do not use this.
 */
export function ArchivedPage({
  t,
  dt,
  my,
  site,
  children,
}: {
  t: Translate;
  dt: FormatDate;
  my: Awaited<ReturnType<typeof pageOrg>>['my'];
  site: { id: string; name: string; archivedAt: Date | null; suspendedAt: Date | null };
  /** What the site is still connected to */
  children?: ReactNode;
}) {
  const canRestore = can(my.role, 'site.publish');
  // Restoring does not lift a stop by the operator
  const restorable = site.suspendedAt ? 'sites.archived.closedStopped' : 'sites.archived.closed';
  return (
    <main className="adm-main">
      <SiteHead
        t={t}
        dt={dt}
        orgSlug={my.org.slug}
        site={site}
        lead={t(canRestore ? restorable : 'sites.archived.closedToYou')}
      />
      {canRestore && <RestoreSite orgId={my.org.id} siteId={site.id} />}
      {children}
    </main>
  );
}
