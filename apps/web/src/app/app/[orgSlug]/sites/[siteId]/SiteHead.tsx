import Link from 'next/link';
import type { Translate } from '@/i18n/t';
import { SiteTabs } from './SiteTabs';

/** The head of the pages around one site: its name, the way to the studio, and the other pages */
export function SiteHead({
  t,
  orgSlug,
  site,
  lead,
}: {
  t: Translate;
  orgSlug: string;
  site: { id: string; name: string };
  /** What the current page is for */
  lead: string;
}) {
  const base = `/app/${orgSlug}/sites/${site.id}`;
  return (
    <>
      <div className="adm-pagehead">
        <h1 className="adm-h1">{site.name}</h1>
        <Link className="adm-btn" href={base}>
          {t('content.shared.toStudio')}
        </Link>
      </div>
      <SiteTabs
        label={t('content.shared.sitePages')}
        links={[
          { href: `${base}/publish`, label: t('canvas.bar.publish') },
          { href: `${base}/facts`, label: t('canvas.menu.facts') },
          { href: `${base}/forms`, label: t('canvas.menu.forms') },
          { href: `${base}/insights`, label: t('canvas.menu.insights') },
          { href: `${base}/extensions`, label: t('canvas.menu.extensions') },
        ]}
      />
      <p className="site-lead">{lead}</p>
    </>
  );
}
