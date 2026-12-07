'use client';

import { apiFetch } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';

export default function SignupPage() {
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">新規登録</h1>
      <AsyncForm
        submitLabel="登録してはじめる"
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
        <Field label="お名前">
          <input name="displayName" autoComplete="name" required maxLength={80} />
        </Field>
        <Field label="会社・団体名">
          <input name="orgName" autoComplete="organization" required maxLength={100} />
        </Field>
        <Field label="メールアドレス">
          <input name="email" type="email" autoComplete="email" required />
        </Field>
        <Field label="パスワード（10文字以上）">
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
        登録済みの方は <a href="/login">ログイン</a>
      </p>
    </div>
  );
}
