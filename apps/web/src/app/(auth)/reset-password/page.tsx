'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';

function ResetForm() {
  const token = useSearchParams().get('token') ?? '';
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <p role="status" className="adm-alert adm-alert--ok">
        パスワードを変更しました。<a href="/login">ログイン</a>してください。
      </p>
    );
  }
  return (
    <AsyncForm
      submitLabel="パスワードを変更"
      onSubmit={async (f) => {
        await apiFetch('/api/v1/auth/password-reset/confirm', {
          body: { token, password: f.get('password') },
        });
        setDone(true);
      }}
    >
      <Field label="新しいパスワード（10文字以上）">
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
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">新しいパスワード</h1>
      <Suspense>
        <ResetForm />
      </Suspense>
    </div>
  );
}
