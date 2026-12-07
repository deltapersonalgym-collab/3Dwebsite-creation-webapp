'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '@/lib/api-client';

/** 送信中・エラー表示を共通化したフォーム。onSubmit は FormData を受け取る。 */
export function AsyncForm({
  onSubmit,
  submitLabel,
  children,
  className,
}: {
  onSubmit: (data: FormData) => Promise<void>;
  submitLabel: string;
  children: ReactNode;
  className?: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await onSubmit(new FormData(e.currentTarget));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '予期しないエラーが発生しました');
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
      <button type="submit" className="adm-btn adm-btn--primary" disabled={pending}>
        {pending ? '処理中…' : submitLabel}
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
