import type { Metadata } from 'next';
import { FitScale } from '@/components/FitScale';
import { getT } from '@/i18n/server';
import { formatRelative } from '@/i18n/format';
import { SitePage } from '@/site-renderer/SitePage';
import type { RenderContext } from '@/site-renderer/types';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { listArchivedSites, listSiteCards } from '@/server/services/sites';
import { CreateSiteForm } from './CreateSiteForm';
import { ArchivedSites, ArchiveSiteButton } from './SiteArchive';
import '../sites.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('sites.title') };
}

export default async function SitesPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}`);
  const { t, locale } = await getT(user);
  const [cards, archived] = await Promise.all([listSiteCards(ctx), listArchivedSites(ctx)]);
  const canCreate = can(my.role, 'site.create');
  // Archiving stops the public site, so it needs both permissions (services/sites.ts)
  const canArchive = !ctx.readOnly && can(my.role, 'site.edit') && can(my.role, 'site.publish');
  return (
    <main className="adm-main">
      <div className="adm-pagehead">
        <div>
          <h1 className="adm-h1">{t('sites.title')}</h1>
          <p className="adm-muted">{t('sites.lead', { org: my.org.name })}</p>
        </div>
        {canCreate && <CreateSiteForm orgId={my.org.id} orgSlug={orgSlug} />}
      </div>
      {cards.length === 0 ? (
        <p className="adm-empty">{t('sites.empty')}</p>
      ) : (
        <ul className="vx-sitegrid" aria-label={t('sites.list')}>
          {cards.map(({ site, document, status }) => {
            const href = `/app/${orgSlug}/sites/${site.id}`;
            const ctxR: RenderContext | null = document
              ? {
                  doc: document,
                  page: document.pages[0]!,
                  mode: 'preview',
                  thumbnail: true,
                  assetUrl: (ref) =>
                    `/api/v1/orgs/${my.org.id}/assets/${ref.assetId}/file${ref.version ? `?v=${ref.version}` : ''}`,
                  pageHref: () => '#',
                }
              : null;
            return (
              <li key={site.id} className="vx-sitecard" data-status={status}>
                <div className="vx-sitecard__thumb">
                  {ctxR && (
                    <FitScale width={1280}>
                      <div inert aria-hidden="true">
                        <SitePage ctx={ctxR} />
                      </div>
                    </FitScale>
                  )}
                  {/* 縮小表示の上を押しても開けるように（中のリンクと入れ子にしない） */}
                  <a className="vx-sitecard__hit" href={href} tabIndex={-1} aria-hidden="true" />
                </div>
                <div className="vx-sitecard__body">
                  <div className="vx-sitecard__title">
                    <a href={href}>{site.name}</a>
                    <span
                      className={`adm-badge ${status === 'published' ? 'adm-badge--ok' : status === 'changed' ? 'adm-badge--accent' : ''}`}
                      data-testid="site-status"
                    >
                      {t(`sites.status.${status}`)}
                    </span>
                  </div>
                  <div className="adm-muted">
                    <time dateTime={site.updatedAt.toISOString()}>
                      {t('sites.updated', { when: formatRelative(site.updatedAt, locale) })}
                    </time>
                    {' · '}
                    {t('sites.revision', { number: site.draftRevisionNumber })}
                  </div>
                  <div className="adm-row vx-sitecard__actions">
                    <a className="adm-btn adm-btn--primary adm-btn--small" href={href}>
                      {t('sites.resume')}
                    </a>
                    <a className="adm-btn adm-btn--small" href={`${href}/facts`}>
                      {t('sites.facts')}
                    </a>
                    <a className="adm-btn adm-btn--small" href={`${href}/publish`}>
                      {t('sites.publish')}
                    </a>
                    {canArchive && (
                      <ArchiveSiteButton
                        orgId={my.org.id}
                        site={{ id: site.id, name: site.name }}
                        published={status !== 'draft'}
                      />
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {archived.length > 0 && (
        <ArchivedSites
          orgId={my.org.id}
          sites={archived.map((s) => ({ ...s, archivedAt: s.archivedAt!.toISOString() }))}
          canRestore={canArchive}
        />
      )}
    </main>
  );
}
