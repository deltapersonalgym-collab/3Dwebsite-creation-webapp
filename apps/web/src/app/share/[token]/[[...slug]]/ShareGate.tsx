'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Field } from '@/components/Form';
import { useHydrated } from '@/components/useHydrated';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

/** 限定共有の入口：許可されたメールアドレスに確認コードを送り、入力してもらう */
export function ShareGate({ token }: { token: string }) {
  const t = useT();
  const router = useRouter();
  const ready = useHydrated();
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
      setError(err instanceof ApiError ? err.message : t('publish.share.gate.unexpected'));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <h1 className="adm-h1">{t('publish.share.title')}</h1>
      {step === 'email' ? (
        <form
          method="post"
          className="adm-stack"
          onSubmit={(e) => {
            e.preventDefault();
            const to = String(new FormData(e.currentTarget).get('email'));
            void run(async () => {
              await apiFetch(`/api/v1/share/${token}/code`, { body: { email: to } });
              setEmail(to);
              setStep('code');
            });
          }}
        >
          <p className="adm-muted">{t('publish.share.gate.emailLead')}</p>
          <Field label={t('publish.share.gate.email')}>
            <input name="email" type="email" required autoComplete="email" defaultValue={email} />
          </Field>
          {error && (
            <div role="alert" className="adm-alert adm-alert--error">
              {error}
            </div>
          )}
          <button type="submit" className="adm-btn adm-btn--primary" disabled={!ready || pending}>
            {pending ? t('publish.share.gate.sending') : t('publish.share.gate.send')}
          </button>
        </form>
      ) : (
        <form
          method="post"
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
            {t('publish.share.gate.sent', { email })}
          </p>
          <Field label={t('publish.share.gate.code')}>
            <input
              className="adm-code"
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
            {pending ? t('publish.share.gate.verifying') : t('publish.share.gate.open')}
          </button>
          <p className="adm-auth__links">
            <button
              type="button"
              className="adm-link"
              onClick={() => {
                setStep('email');
                setCode('');
                setError(null);
              }}
            >
              {t('publish.share.gate.reenter')}
            </button>
          </p>
        </form>
      )}
    </>
  );
}
