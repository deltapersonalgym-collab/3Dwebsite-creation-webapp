'use client';

import { useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

export default function ForgotPasswordPage() {
  const t = useT();
  const [sentTo, setSentTo] = useState<string | null>(null);
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">
        {t(sentTo === null ? 'auth.forgot.title' : 'auth.forgot.sentTitle')}
      </h1>
      {sentTo === null ? (
        <AsyncForm
          submitLabel={t('auth.forgot.submit')}
          onSubmit={async (f) => {
            const email = String(f.get('email'));
            await apiFetch('/api/v1/auth/password-reset', { body: { email } });
            setSentTo(email);
          }}
        >
          <Field label={t('auth.forgot.email')}>
            <input name="email" type="email" autoComplete="email" required />
          </Field>
        </AsyncForm>
      ) : (
        <p role="status">{t('auth.forgot.sent', { email: sentTo })}</p>
      )}
      <p className="adm-auth__links">
        <a href="/login">{t('auth.forgot.backToLogin')}</a>
        {sentTo !== null && (
          <button type="button" className="adm-link" onClick={() => setSentTo(null)}>
            {t('auth.forgot.again')}
          </button>
        )}
      </p>
    </div>
  );
}
