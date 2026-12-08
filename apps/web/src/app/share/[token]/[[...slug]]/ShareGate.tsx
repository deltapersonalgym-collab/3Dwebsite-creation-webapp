'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Field } from '@/components/Form';
import { apiFetch, ApiError } from '@/lib/api-client';

/** 限定共有の入口：許可されたメールアドレスに確認コードを送り、入力してもらう */
export function ShareGate({ token }: { token: string }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<void>) {
    setPending(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '予期しないエラーが発生しました');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="adm-card adm-stack">
      <h1 className="adm-h1">限定公開のプレビュー</h1>
      {step === 'email' ? (
        <form
          className="adm-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await apiFetch(`/api/v1/share/${token}/code`, { body: { email } });
              setStep('code');
            });
          }}
        >
          <p className="adm-muted">
            閲覧を許可されたメールアドレスを入力してください。確認コードをお送りします。
          </p>
          <Field label="メールアドレス">
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          {error && (
            <div role="alert" className="adm-alert adm-alert--error">
              {error}
            </div>
          )}
          <button type="submit" className="adm-btn adm-btn--primary" disabled={pending}>
            {pending ? '送信中…' : '確認コードを送る'}
          </button>
        </form>
      ) : (
        <form
          className="adm-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await apiFetch(`/api/v1/share/${token}/verify`, { body: { email, code } });
              router.refresh();
            });
          }}
        >
          <p role="status" className="adm-muted">
            {email} が閲覧を許可されている場合、確認コードを送りました（有効期限10分）。
          </p>
          <Field label="確認コード（6桁）">
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </Field>
          {error && (
            <div role="alert" className="adm-alert adm-alert--error">
              {error}
            </div>
          )}
          <button type="submit" className="adm-btn adm-btn--primary" disabled={pending}>
            {pending ? '確認中…' : 'プレビューを開く'}
          </button>
          <button
            type="button"
            className="adm-btn"
            onClick={() => {
              setStep('email');
              setCode('');
              setError(null);
            }}
          >
            メールアドレスを入力し直す
          </button>
        </form>
      )}
    </div>
  );
}
