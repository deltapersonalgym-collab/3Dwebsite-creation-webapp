import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { AppError } from '@/server/errors';
import { localizeError } from '@/server/i18n-errors';
import { orReason, pageOrg } from '@/server/page-auth';
import { hasAi } from '@/server/config';
import { newSiteState } from '@/server/services/sites';
import { BriefStart } from './BriefStart';
import { keepsWork, TemplateGallery } from './TemplateGallery';
import '../../sites.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('sites.create.submit') };
}

export default async function NewSitePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ template?: string | string[]; brief?: string | string[] }>;
}) {
  const [{ orgSlug }, { template, brief }] = await Promise.all([params, searchParams]);
  const wanted = typeof template === 'string' ? template : null;
  const ai = hasAi();
  const go = ai && brief === '1';
  const query = wanted ? `?template=${encodeURIComponent(wanted)}` : go ? '?brief=1' : '';
  const here = `/app/${orgSlug}/new${query}`;
  const { my, ctx, user } = await pageOrg(orgSlug, here);
  if (!can(my.role, 'site.create')) notFound();
  const { t, locale } = await getT(user);
  const [state, kept] = await Promise.all([orReason(newSiteState(ctx)), keepsWork()]);
  const blocked = state instanceof AppError;
  return (
    <main className="adm-main vx-sites">
      <div className="adm-pagehead">
        <div>
          <h1 className="adm-h1">
            {t(ai && !blocked ? 'sites.brief.ask' : 'sites.create.submit')}
          </h1>
          {ai && !blocked ? (
            <p className="adm-muted">{t('panels.ai.newSite.lead')}</p>
          ) : (
            !kept && !blocked && <p className="adm-muted">{t('sites.create.lead')}</p>
          )}
        </div>
      </div>
      {blocked ? (
        <div className="adm-stack" data-testid="new-site-blocked">
          <p>{localizeError(locale, state.code, state.message, state.details)}</p>
          <div>
            {state.code === 'org_deletion_scheduled' ? (
              <a className="adm-btn" href={`/app/${orgSlug}/settings`}>
                {t('nav.deletionLink')}
              </a>
            ) : (
              <a className="adm-btn" href={`/app/${orgSlug}/billing`}>
                {t('nav.billingLink')}
              </a>
            )}
          </div>
        </div>
      ) : (
        <>
          {ai && <BriefStart orgId={ctx.orgId} orgSlug={orgSlug} go={go && !state.full} examples />}
          {ai && !kept && <h2 className="adm-h2">{t('sites.create.kept.templates')}</h2>}
          <TemplateGallery
            ctx={ctx}
            orgSlug={orgSlug}
            orgName={my.org.name}
            first={state.first}
            t={t}
            locale={locale}
            open={wanted}
            full={state.full}
            kept={kept}
          />
        </>
      )}
    </main>
  );
}
