'use client';

import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { useT } from '@/i18n/client';

/**
 * Shown in place of a page that failed while it was drawn. The menu around it keeps working, and what
 * was typed until then has already been handed over for saving.
 */
export default function PageError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const t = useT();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  useEffect(() => console.error(error), [error]);
  return (
    <main className="adm-main">
      <div role="alert">
        <h1 className="adm-h1">{t('errorPage.crash.title')}</h1>
        <div className="adm-stack">
          <p className="adm-muted">{t('errorPage.crash.body')}</p>
          {error.digest && (
            <p className="adm-muted">{t('errorPage.crash.reference', { code: error.digest })}</p>
          )}
          <div className="adm-actions">
            <button type="button" className="adm-btn" onClick={() => retry()}>
              {t('errorPage.crash.reload')}
            </button>
            {/* The studio has no menu around it that would lead out */}
            <a className="adm-btn adm-btn--ghost" href={`/app/${orgSlug}`}>
              {t('errorPage.notFound.toSites')}
            </a>
          </div>
        </div>
      </div>
    </main>
  );
}
