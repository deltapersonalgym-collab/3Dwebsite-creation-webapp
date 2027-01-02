'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { useT } from '@/i18n/client';
import { ApiError } from '@/lib/api-client';
import { useHydrated } from './useHydrated';

/** 送信中・エラー表示を共通化したフォーム。onSubmit は FormData を受け取る。 */
export function AsyncForm({
  onSubmit,
  onError,
  submitLabel,
  disabled,
  secondary,
  danger,
  onCancel,
  children,
  className,
  label,
}: {
  onSubmit: (data: FormData) => Promise<void>;
  /** Returns true if it has shown the error itself, like the upgrade prompt. Otherwise the form shows it */
  onError?: (error: unknown) => boolean;
  submitLabel: string;
  /** Something is still missing before it can be sent */
  disabled?: boolean;
  /** The page has a more important action than this one */
  secondary?: boolean;
  /** What it does cannot be taken back */
  danger?: boolean;
  /** Adds a second button that leaves the form, as in a dialog */
  onCancel?: () => void;
  children: ReactNode;
  className?: string;
  /** Name of the form, where the page has several */
  label?: string;
}) {
  const t = useT();
  const ready = useHydrated();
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
  const kind = danger ? 'adm-btn--danger' : secondary ? '' : 'adm-btn--primary';
  const submit = (
    <button
      type="submit"
      className={`adm-btn ${kind}`.trim()}
      disabled={!ready || pending || disabled}
    >
      {pending ? t('auth.submitting') : submitLabel}
    </button>
  );
  return (
    <form
      method="post"
      onSubmit={handle}
      className={className ?? 'adm-stack'}
      noValidate={false}
      aria-label={label}
    >
      {children}
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      {onCancel ? (
        <div className="adm-actions">
          {submit}
          <button type="button" className="adm-btn" disabled={pending} onClick={onCancel}>
            {t('common.cancel')}
          </button>
        </div>
      ) : (
        submit
      )}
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
