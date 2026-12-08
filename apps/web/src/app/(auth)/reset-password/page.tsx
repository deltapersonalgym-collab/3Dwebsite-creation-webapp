'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

function ResetForm() {
  const t = useT();
  const token = useSearchParams().get('token') ?? '';
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <p role="status" className="adm-alert adm-alert--ok">
        {t('auth.reset.done')}
        <a href="/login">{t('auth.reset.login')}</a>
        {t('auth.reset.doneSuffix')}
      </p>
    );
  }
  return (
    <AsyncForm
      submitLabel={t('auth.reset.submit')}
      onSubmit={async (f) => {
        await apiFetch('/api/v1/auth/password-reset/confirm', {
          body: { token, password: f.get('password') },
        });
        setDone(true);
      }}
    >
      <Field label={t('auth.reset.password')}>
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
        />
      </Field>
    </AsyncForm>
  );
}

export default function ResetPasswordPage() {
  const t = useT();
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">{t('auth.reset.title')}</h1>
      <Suspense>
        <ResetForm />
      </Suspense>
    </div>
  );
}
