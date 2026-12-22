'use client';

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
  useEffect(() => console.error(error), [error]);
  return (
    <main className="adm-main">
      <div className="adm-stack" role="alert">
        <h1 className="adm-h1">{t('errorPage.crash.title')}</h1>
        <p>{t('errorPage.crash.body')}</p>
        {error.digest && (
          <p className="adm-muted">{t('errorPage.crash.reference', { code: error.digest })}</p>
        )}
        <p>
          <button type="button" className="adm-btn adm-btn--primary" onClick={() => retry()}>
            {t('errorPage.crash.reload')}
          </button>
        </p>
      </div>
    </main>
  );
}
