'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { useT } from '@/i18n/client';
import { ApiError } from '@/lib/api-client';

/** 送信中・エラー表示を共通化したフォーム。onSubmit は FormData を受け取る。 */
export function AsyncForm({
  onSubmit,
  onError,
  submitLabel,
  secondary,
  children,
  className,
}: {
  onSubmit: (data: FormData) => Promise<void>;
  /** Returns true if it has shown the error itself, like the upgrade prompt. Otherwise the form shows it */
  onError?: (error: unknown) => boolean;
  submitLabel: string;
  /** The page has a more important action than this one */
  secondary?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const t = useT();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await onSubmit(new FormData(e.currentTarget));
    } catch (err) {
      if (!onError?.(err))
        setError(err instanceof ApiError ? err.message : t('common.unexpectedError'));
    } finally {
      setPending(false);
    }
  }
  return (
    <form onSubmit={handle} className={className ?? 'adm-stack'} noValidate={false}>
      {children}
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      <button
        type="submit"
        className={secondary ? 'adm-btn' : 'adm-btn adm-btn--primary'}
        disabled={pending}
      >
        {pending ? t('auth.submitting') : submitLabel}
      </button>
    </form>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="adm-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
