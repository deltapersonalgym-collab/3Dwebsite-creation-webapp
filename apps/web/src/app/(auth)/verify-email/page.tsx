'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { DocumentLink } from '@/components/DocumentLink';
import { AsyncForm } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

type State = 'pending' | 'ok' | 'sent' | { error: unknown };

function Verify() {
  const t = useT();
  const token = useSearchParams().get('token') ?? '';
  const [state, setState] = useState<State>('pending');
  useEffect(() => {
    apiFetch('/api/v1/auth/verify-email', { body: { token } })
      .then(() => setState('ok'))
      .catch((error) => setState({ error }));
  }, [token]);

  if (state === 'pending')
    return (
      <>
        <h1 className="adm-h1">{t('auth.verify.title')}</h1>
        <p role="status" className="adm-late">
          {t('auth.verify.pending')}
        </p>
      </>
    );
  if (state === 'ok')
    return (
      <>
        <h1 className="adm-h1">{t('auth.verify.title')}</h1>
        <p role="status" className="adm-alert adm-alert--ok">
          {t('auth.verify.ok')}
        </p>
        <DocumentLink className="adm-btn adm-btn--primary" href="/app">
          {t('auth.verify.toApp')}
        </DocumentLink>
      </>
    );
  if (state === 'sent')
    return (
      <>
        <h1 className="adm-h1">{t('auth.verify.title')}</h1>
        <p role="status">{t('auth.verify.sent')}</p>
      </>
    );
  const { error } = state;
  return (
    <>
      <h1 className="adm-h1">{t('auth.verify.failed')}</h1>
      <p role="alert">
        {!(error instanceof ApiError)
          ? t('common.unexpectedError')
          : error.code === 'bad_request'
            ? t('auth.verify.invalid')
            : error.message}
      </p>
      {/* Works for people who are logged in; the others are told to log in first */}
      <AsyncForm
        submitLabel={t('auth.verify.resend')}
        onSubmit={async () => {
          const r = await apiFetch<{ alreadyVerified: boolean }>(
            '/api/v1/auth/verify-email/resend',
            { body: {} },
          );
          setState(r.alreadyVerified ? 'ok' : 'sent');
        }}
      >
        {null}
      </AsyncForm>
      <p className="adm-auth__links">
        <DocumentLink href="/app">{t('auth.verify.toApp')}</DocumentLink>
      </p>
    </>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="adm-card adm-stack">
      <Suspense>
        <Verify />
      </Suspense>
    </div>
  );
}
