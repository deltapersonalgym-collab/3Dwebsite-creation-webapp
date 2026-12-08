'use client';

import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

export function LoginForm({ next }: { next: string }) {
  const t = useT();
  return (
    <AsyncForm
      submitLabel={t('auth.login.submit')}
      onSubmit={async (f) => {
        await apiFetch('/api/v1/auth/login', {
          body: { email: f.get('email'), password: f.get('password') },
        });
        window.location.assign(next);
      }}
    >
      <Field label={t('auth.login.email')}>
        <input name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label={t('auth.login.password')}>
        <input name="password" type="password" autoComplete="current-password" required />
      </Field>
    </AsyncForm>
  );
}
