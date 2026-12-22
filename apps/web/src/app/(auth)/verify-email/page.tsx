'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { DocumentLink } from '@/components/DocumentLink';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

function Verify() {
  const t = useT();
  const token = useSearchParams().get('token') ?? '';
  const [state, setState] = useState<'pending' | 'ok' | { error: string }>('pending');
  useEffect(() => {
    apiFetch('/api/v1/auth/verify-email', { body: { token } })
      .then(() => setState('ok'))
      .catch((e) => setState({ error: e instanceof ApiError ? e.message : '' }));
  }, [token]);
  if (state === 'pending') return <p role="status">{t('auth.verify.pending')}</p>;
  if (state === 'ok')
    return (
      <p role="status" className="adm-alert adm-alert--ok">
        {t('auth.verify.ok')}
        <DocumentLink href="/app">{t('auth.verify.toApp')}</DocumentLink>
      </p>
    );
  return (
    <p role="alert" className="adm-alert adm-alert--error">
      {state.error || t('auth.verify.failed')}
    </p>
  );
}

export default function VerifyEmailPage() {
  const t = useT();
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">{t('auth.verify.title')}</h1>
      <Suspense>
        <Verify />
      </Suspense>
    </div>
  );
}
