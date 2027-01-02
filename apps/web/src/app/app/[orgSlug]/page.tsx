import type { Metadata } from 'next';
import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { SiteThumb } from '@/components/SiteThumb';
import { StillsForCards } from '@/components/stills';
import { formatRelative } from '@/i18n/format';
import { getT } from '@/i18n/server';
import { assetFileUrl } from '@/lib/asset-url';
import { can } from '@/server/authz';
import { hasAi } from '@/server/config';
import { pageOrg } from '@/server/page-auth';
import { listArchivedSites, listSiteCards } from '@/server/services/sites';
import { BriefStart } from './new/BriefStart';
import { keepsWork, TemplateGallery } from './new/TemplateGallery';
import { ArchivedSites, SiteList, SiteMenu } from './SiteList';
import '../sites.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('sites.title') };
}

export default async function SitesPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ template?: string | string[] }>;
}) {
  const [{ orgSlug }, { template }] = await Promise.all([params, searchParams]);
  const { my, ctx, user } = await pageOrg(orgSlug, `/app/${orgSlug}`);
  const { t, locale } = await getT(user);
  const [cards, archived] = await Promise.all([listSiteCards(ctx), listArchivedSites(ctx)]);
  const canCreate = can(my.role, 'site.create');
  // Archiving takes the public pages down, and restoring brings them back (services/sites.ts)
  const canArchive = !ctx.readOnly && can(my.role, 'site.publish');
  const orgId = my.org.id;
  const start = canCreate && cards.length === 0;
  const kept = start && (await keepsWork());
  const first = archived.length === 0;
  const ai = canCreate && hasAi();
  return (
    <main className="adm-main vx-sites">
      <div className="adm-pagehead">
        {start ? (
          <div>
            <h1 className="adm-h1">
              {t(ai ? 'sites.brief.ask' : first ? 'sites.create.first' : 'sites.create.submit')}
            </h1>
            {ai ? (
              <p className="adm-muted">{t('panels.ai.newSite.lead')}</p>
            ) : (
              !kept && <p className="adm-muted">{t('sites.create.lead')}</p>
            )}
          </div>
        ) : (
          <h1 className="adm-h1">{t('sites.title')}</h1>
        )}
        {canCreate && !start && (
          <Link className="adm-btn adm-btn--primary" href={`/app/${orgSlug}/new`}>
            {t('sites.create.submit')}
          </Link>
        )}
      </div>
      {ai && <BriefStart orgId={orgId} orgSlug={orgSlug} examples={start} />}
      {ai && start && !kept && <h2 className="adm-h2">{t('sites.create.kept.templates')}</h2>}
      {start && (
        <TemplateGallery
          ctx={ctx}
          orgSlug={orgSlug}
          orgName={my.org.name}
          first={first}
          t={t}
          locale={locale}
          open={typeof template === 'string' ? template : null}
          kept={kept}
        />
      )}
      {cards.length === 0 && !start && <p className="adm-empty">{t('sites.empty')}</p>}
      <SiteList
        orgId={orgId}
        items={cards.map(({ site, document, status, stills }) => {
          const href = `/app/${orgSlug}/sites/${site.id}`;
          return {
            id: site.id,
            name: site.name,
            card: (
              <article className="vx-sitecard" data-status={status}>
                {document ? (
                  <SiteThumb
                    doc={document}
                    assetUrl={(ref) => assetFileUrl(orgId, ref)}
                    stills={(sceneId) => stills.get(sceneId) ?? null}
                  />
                ) : (
                  <div className="vx-sitethumb" />
                )}
                <div className="vx-sitecard__body">
                  <h2>
                    <a href={href}>{site.name}</a>
                  </h2>
                  <p>
                    <span className="vx-sitecard__status" data-testid="site-status">
                      {t(`sites.status.${status}`)}
                    </span>
                    <time dateTime={site.updatedAt.toISOString()}>
                      {t('sites.updated', { when: formatRelative(site.updatedAt, locale) })}
                    </time>
                  </p>
                  <SiteMenu
                    site={{
                      id: site.id,
                      name: site.name,
                      published: status === 'published' || status === 'changed',
                    }}
                    href={href}
                    preview={`/preview/${orgSlug}/${site.id}`}
                    canArchive={canArchive}
                  />
                </div>
              </article>
            ),
          };
        })}
      />
      <StillsForCards
        orgId={orgId}
        siteIds={cards.filter((c) => !c.stillsCurrent).map((c) => c.site.id)}
      />
      {archived.length > 0 && (
        <details className="vx-archived">
          <summary>
            <Icon name="chevronRight" size={16} />
            {t('sites.archived.heading')}
            <span>{archived.length}</span>
          </summary>
          <ArchivedSites
            orgId={orgId}
            sites={archived.map((s) => ({ ...s, archivedAt: s.archivedAt!.toISOString() }))}
            canRestore={canArchive}
          />
        </details>
      )}
    </main>
  );
}
