'use client';

import { useParams } from 'next/navigation';
import { useT } from '@/i18n/client';

/** Shown in place of a page that is not there (any more). The menu of the organization stays around it */
export default function PageNotFound() {
  const t = useT();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  return (
    <main className="adm-main">
      <h1 className="adm-h1">{t('errorPage.notFound.title')}</h1>
      <div className="adm-stack">
        <p className="adm-muted">{t('errorPage.notFound.body')}</p>
        <a className="adm-btn" href={`/app/${orgSlug}`}>
          {t('errorPage.notFound.toSites')}
        </a>
      </div>
    </main>
  );
}
