'use client';

import { useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

/** Password first; for accounts with two-factor authentication, a code in a second step */
export function LoginForm({ next }: { next: string }) {
  const t = useT();
  const [step, setStep] = useState<'password' | 'code' | 'recovery'>('password');
  const open = () => window.location.assign(next);

  if (step === 'password')
    return (
      <>
        <AsyncForm
          key="password"
          submitLabel={t('auth.login.submit')}
          onSubmit={async (f) => {
            const r = await apiFetch<{ twoFactor?: boolean }>('/api/v1/auth/login', {
              body: { email: f.get('email'), password: f.get('password') },
            });
            if (r.twoFactor) setStep('code');
            else open();
          }}
        >
          <Field label={t('auth.login.email')}>
            <input name="email" type="email" autoComplete="email" required />
          </Field>
          <Field label={t('auth.login.password')}>
            <input name="password" type="password" autoComplete="current-password" required />
          </Field>
        </AsyncForm>
        <p className="adm-muted">
          <a href="/forgot-password">{t('auth.login.forgot')}</a> ／{' '}
          <a href="/signup">{t('auth.login.signup')}</a>
        </p>
      </>
    );

  const recovery = step === 'recovery';
  return (
    <>
      <p role="status" style={{ margin: 0 }}>
        {t(recovery ? 'security.login.recoveryLead' : 'security.login.codeLead')}
      </p>
      <AsyncForm
        key={step}
        submitLabel={t('auth.login.submit')}
        onSubmit={async (f) => {
          await apiFetch('/api/v1/auth/login/second-factor', { body: { code: f.get('code') } });
          open();
        }}
      >
        <Field label={t(recovery ? 'security.login.recovery' : 'security.login.code')}>
          <input
            name="code"
            autoFocus
            required
            autoComplete={recovery ? 'off' : 'one-time-code'}
            inputMode={recovery ? 'text' : 'numeric'}
            autoCapitalize="none"
            spellCheck={false}
          />
        </Field>
      </AsyncForm>
      <p className="adm-row">
        <button
          type="button"
          className="adm-btn adm-btn--ghost adm-btn--small"
          onClick={() => setStep(recovery ? 'code' : 'recovery')}
        >
          {t(recovery ? 'security.login.useApp' : 'security.login.useRecovery')}
        </button>
        <button
          type="button"
          className="adm-btn adm-btn--ghost adm-btn--small"
          onClick={() => setStep('password')}
        >
          {t('security.login.startOver')}
        </button>
      </p>
    </>
  );
}
