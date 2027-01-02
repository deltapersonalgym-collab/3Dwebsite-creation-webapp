'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

function ResetForm() {
  const t = useT();
  const token = useSearchParams().get('token') ?? '';
  const [done, setDone] = useState(false);
  if (done)
    return (
      <>
        <h1 className="adm-h1">{t('auth.reset.done')}</h1>
        <p role="status">{t('auth.reset.doneLead')}</p>
        <a className="adm-btn adm-btn--primary" href="/login">
          {t('auth.reset.login')}
        </a>
      </>
    );
  return (
    <>
      <h1 className="adm-h1">{t('auth.reset.title')}</h1>
      <AsyncForm
        submitLabel={t('auth.reset.submit')}
        onSubmit={async (f) => {
          await apiFetch('/api/v1/auth/password-reset/confirm', {
            body: { token, password: f.get('password') },
          }).catch((e: unknown) => {
            throw e instanceof ApiError && e.code === 'bad_request'
              ? new ApiError(e.status, e.code, t('auth.reset.invalid'), null)
              : e;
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
      <p className="adm-auth__links">
        <a href="/forgot-password">{t('auth.reset.again')}</a>
      </p>
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="adm-card adm-stack">
      <Suspense>
        <ResetForm />
      </Suspense>
    </div>
  );
}
