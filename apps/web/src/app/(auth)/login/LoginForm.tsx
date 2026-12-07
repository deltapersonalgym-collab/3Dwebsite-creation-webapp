'use client';

import { apiFetch } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';

export function LoginForm({ next }: { next: string }) {
  return (
    <AsyncForm
      submitLabel="ログイン"
      onSubmit={async (f) => {
        await apiFetch('/api/v1/auth/login', {
          body: { email: f.get('email'), password: f.get('password') },
        });
        window.location.assign(next);
      }}
    >
      <Field label="メールアドレス">
        <input name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="パスワード">
        <input name="password" type="password" autoComplete="current-password" required />
      </Field>
    </AsyncForm>
  );
}
