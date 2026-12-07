'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">パスワードの再設定</h1>
      {sent ? (
        <p role="status" className="adm-alert adm-alert--ok">
          登録があれば、再設定用のメールを送信しました。メールのURLは1時間有効です。
        </p>
      ) : (
        <AsyncForm
          submitLabel="再設定メールを送る"
          onSubmit={async (f) => {
            await apiFetch('/api/v1/auth/password-reset', { body: { email: f.get('email') } });
            setSent(true);
          }}
        >
          <Field label="登録したメールアドレス">
            <input name="email" type="email" autoComplete="email" required />
          </Field>
        </AsyncForm>
      )}
      <p className="adm-muted">
        <a href="/login">ログインへ戻る</a>
      </p>
    </div>
  );
}
