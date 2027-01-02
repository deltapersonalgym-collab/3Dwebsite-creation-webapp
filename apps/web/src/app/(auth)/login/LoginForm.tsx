'use client';

import { useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { withNext } from '@/lib/safe-next';

/** Password first; for accounts with two-factor authentication, a code in a second step */
export function LoginForm({ next }: { next: string }) {
  const t = useT();
  const [step, setStep] = useState<'password' | 'code' | 'recovery'>('password');
  const open = () => window.location.assign(next);

  if (step === 'password')
    return (
      <>
        <h1 className="adm-h1">{t('auth.login.title')}</h1>
        {next.startsWith('/invite') && <p className="adm-muted">{t('auth.login.forInvite')}</p>}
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
        <p className="adm-auth__links">
          <a href="/forgot-password">{t('auth.login.forgot')}</a>
          <a href={withNext('/signup', next)}>{t('auth.login.signup')}</a>
        </p>
      </>
    );

  const recovery = step === 'recovery';
  return (
    <>
      <h1 className="adm-h1">
        {t(recovery ? 'security.login.recovery' : 'security.twoFactor.title')}
      </h1>
      <p role="status" className="adm-muted">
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
            className={recovery ? undefined : 'adm-code'}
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
      <p className="adm-auth__links">
        <button
          type="button"
          className="adm-link"
          onClick={() => setStep(recovery ? 'code' : 'recovery')}
        >
          {t(recovery ? 'security.login.useApp' : 'security.login.useRecovery')}
        </button>
        <button type="button" className="adm-link" onClick={() => setStep('password')}>
          {t('security.login.startOver')}
        </button>
      </p>
    </>
  );
}
