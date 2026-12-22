'use client';

import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { hasKeptWork, LOG_IN_WITH_WORK } from '@/lib/kept-work';

export default function SignupPage() {
  const t = useT();
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">{t('auth.signup.title')}</h1>
      <AsyncForm
        submitLabel={t('auth.signup.submit')}
        onSubmit={async (f) => {
          const r = await apiFetch<{ org: { slug: string } }>('/api/v1/auth/signup', {
            body: {
              displayName: f.get('displayName'),
              orgName: f.get('orgName'),
              email: f.get('email'),
              password: f.get('password'),
            },
          });
          window.location.assign(`/app/${r.org.slug}`);
        }}
      >
        <Field label={t('auth.signup.displayName')}>
          <input name="displayName" autoComplete="name" required maxLength={80} />
        </Field>
        <Field label={t('auth.signup.orgName')}>
          <input name="orgName" autoComplete="organization" required maxLength={100} />
        </Field>
        <Field label={t('auth.signup.email')}>
          <input name="email" type="email" autoComplete="email" required />
        </Field>
        <Field label={t('auth.signup.password')}>
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
          />
        </Field>
      </AsyncForm>
      <p className="adm-muted">
        {t('auth.signup.haveAccount')}{' '}
        <a
          href="/login"
          onClick={(e) => {
            if (hasKeptWork()) e.currentTarget.href = LOG_IN_WITH_WORK;
          }}
        >
          {t('auth.signup.login')}
        </a>
      </p>
    </div>
  );
}
