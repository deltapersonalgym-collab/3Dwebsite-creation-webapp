'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { useHydrated } from '@/components/useHydrated';
import { apiFetch, ApiError } from '@/lib/api-client';
import { RequestIds } from '@/lib/request-ids';
import type { textsOf } from '../texts';

type Words = Omit<ReturnType<typeof textsOf>['enterprise']['form'], 'use'>;

/** The inquiry itself. What was sent is replaced by a confirmation, so that nobody sends it twice by accident */
export function InquiryForm({
  words: w,
  name,
  email,
  children,
}: {
  /** The page hands them over, so that it need not load all texts of the app */
  words: Words;
  /** Known if the person is logged in */
  name?: string;
  email?: string;
  /** What happens to the data */
  children: ReactNode;
}) {
  // A second click or a retry after a lost answer stays one inquiry
  const [requestIds] = useState(() => new RequestIds('inq'));
  const ready = useHydrated();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const inquiry = Object.fromEntries(new FormData(e.currentTarget));
    setPending(true);
    setError(null);
    try {
      await apiFetch('/api/v1/sales/inquiries', {
        body: { ...inquiry, requestId: requestIds.idFor(inquiry) },
      });
      setSentTo(String(inquiry.email));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : w.failed);
    } finally {
      setPending(false);
    }
  }

  if (sentTo)
    return (
      <div role="status" className="inquiry__sent">
        <h2>{w.sent}</h2>
        <p>{w.sentText.replace('{email}', sentTo)}</p>
      </div>
    );
  return (
    <form method="post" onSubmit={send}>
      <label>
        <span>{w.company}</span>
        <input name="company" required maxLength={100} autoComplete="organization" />
      </label>
      <label>
        <span>{w.name}</span>
        <input name="name" required maxLength={80} autoComplete="name" defaultValue={name} />
      </label>
      <label>
        <span>{w.email}</span>
        <input
          name="email"
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          defaultValue={email}
        />
      </label>
      <label>
        <span>{w.message}</span>
        <textarea name="message" required maxLength={4000} rows={6} aria-describedby="hint" />
      </label>
      <p id="hint">{w.messageHint}</p>
      {/* Nobody can see or reach this field. A program that fills in everything gives itself away */}
      <div className="vx-visually-hidden" aria-hidden="true">
        <input name="_hp" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>
      {error && (
        <p role="alert" className="inquiry__error">
          {error}
        </p>
      )}
      <button type="submit" className="mk-button mk-button--main" disabled={!ready || pending}>
        {pending ? w.pending : w.submit}
      </button>
      <p>{children}</p>
    </form>
  );
}
