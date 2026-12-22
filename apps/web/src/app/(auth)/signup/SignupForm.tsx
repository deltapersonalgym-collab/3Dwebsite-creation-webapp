'use client';

import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { START_PAGE, withNext } from '@/lib/safe-next';

export function SignupForm({ next }: { next: string }) {
  const t = useT();
  return (
    <>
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
          window.location.assign(next === START_PAGE ? `/app/${r.org.slug}` : next);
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
        <a href={withNext('/login', next)}>{t('auth.signup.login')}</a>
      </p>
    </>
  );
}
