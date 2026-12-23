import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getT } from '@/i18n/server';
import { can } from '@/server/authz';
import { pageOrg } from '@/server/page-auth';
import { newSiteState } from '@/server/services/sites';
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
  searchParams: Promise<{ template?: string | string[] }>;
}) {
  const [{ orgSlug }, { template }] = await Promise.all([params, searchParams]);
  const wanted = typeof template === 'string' ? template : null;
  const here = `/app/${orgSlug}/new${wanted ? `?template=${encodeURIComponent(wanted)}` : ''}`;
  const { my, ctx, user } = await pageOrg(orgSlug, here);
  if (!can(my.role, 'site.create')) notFound();
  const { t, locale } = await getT(user);
  const [{ first, full }, kept] = await Promise.all([newSiteState(ctx), keepsWork()]);
  return (
    <main className="adm-main vx-sites">
      <div className="adm-pagehead">
        <div>
          <h1 className="adm-h1">{t('sites.create.submit')}</h1>
          {!kept && <p className="adm-muted">{t('sites.create.lead')}</p>}
        </div>
      </div>
      <TemplateGallery
        ctx={ctx}
        orgSlug={orgSlug}
        orgName={my.org.name}
        first={first}
        t={t}
        locale={locale}
        open={wanted}
        full={full}
        kept={kept}
      />
    </main>
  );
}
