'use client';

import { useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

export default function ForgotPasswordPage() {
  const t = useT();
  const [sent, setSent] = useState(false);
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">{t('auth.forgot.title')}</h1>
      {sent ? (
        <p role="status" className="adm-alert adm-alert--ok">
          {t('auth.forgot.sent')}
        </p>
      ) : (
        <AsyncForm
          submitLabel={t('auth.forgot.submit')}
          onSubmit={async (f) => {
            await apiFetch('/api/v1/auth/password-reset', { body: { email: f.get('email') } });
            setSent(true);
          }}
        >
          <Field label={t('auth.forgot.email')}>
            <input name="email" type="email" autoComplete="email" required />
          </Field>
        </AsyncForm>
      )}
      <p className="adm-muted">
        <a href="/login">{t('auth.forgot.backToLogin')}</a>
      </p>
    </div>
  );
}
