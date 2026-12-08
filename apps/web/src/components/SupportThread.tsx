'use client';

import { useState } from 'react';
import { ApiError } from '@/lib/api-client';

export interface SupportMessage {
  id: string;
  authorKind: 'customer' | 'operator';
  authorName: string;
  body: string;
  createdAt: string;
}
export type SupportStatus = 'open' | 'answered' | 'closed';

export const SUPPORT_STATUS: Record<SupportStatus, { label: string; cls: string }> = {
  open: { label: '運営の対応待ち', cls: 'adm-badge--warn' },
  answered: { label: '返信あり', cls: 'adm-badge--ok' },
  closed: { label: '解決済み', cls: '' },
};

export const supportTime = (s: string) =>
  new Date(s).toLocaleString('ja-JP', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Tokyo',
  });

const newRequestId = () => `req_${crypto.randomUUID().replace(/-/g, '')}`;

/**
 * 問い合わせのやり取りと返信の欄（顧客・運営者の画面で共通）。
 * 返信の再送（通信の失敗・二度押し）は同じ requestId で送り、1件にまとめる。
 */
export function SupportThread({
  messages,
  status,
  replyLabel,
  closedNote,
  onReply,
  onClose,
}: {
  messages: SupportMessage[];
  status: SupportStatus;
  replyLabel: string;
  /** 解決済みのときに返信の欄の代わりに出す説明（null なら返信できる） */
  closedNote: string | null;
  onReply: (body: string, requestId: string) => Promise<void>;
  onClose: (() => Promise<void>) | null;
}) {
  const [body, setBody] = useState('');
  const [requestId, setRequestId] = useState(newRequestId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="adm-stack">
      <ol className="support__thread" aria-label="やり取り">
        {messages.map((m) => (
          <li
            key={m.id}
            className={`adm-card support__msg-card${m.authorKind === 'operator' ? ' support__msg--operator' : ''}`}
          >
            <div className="adm-row" style={{ justifyContent: 'space-between' }}>
              <strong>{m.authorName}</strong>
              <span className="adm-muted">{supportTime(m.createdAt)}</span>
            </div>
            <p className="support__msg">{m.body}</p>
          </li>
        ))}
      </ol>
      {closedNote && status === 'closed' ? <p className="adm-muted">{closedNote}</p> : null}
      {(!closedNote || status !== 'closed') && (
        <form
          className="adm-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setPending(true);
            setError(null);
            try {
              await onReply(body, requestId);
              setBody('');
              setRequestId(newRequestId());
            } catch (err) {
              setError(
                err instanceof ApiError ? err.message : '送信できませんでした。再度お試しください',
              );
            } finally {
              setPending(false);
            }
          }}
        >
          <label className="adm-field">
            <span>{replyLabel}</span>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              required
              maxLength={10000}
            />
          </label>
          {error && (
            <div role="alert" className="adm-alert adm-alert--error">
              {error}
            </div>
          )}
          <div className="adm-row">
            <button className="adm-btn adm-btn--primary" disabled={pending || !body.trim()}>
              {pending ? '送信中…' : '送信する'}
            </button>
            {onClose && status !== 'closed' && (
              <button
                type="button"
                className="adm-btn"
                disabled={pending}
                onClick={async () => {
                  setPending(true);
                  setError(null);
                  try {
                    await onClose();
                  } catch (err) {
                    setError(err instanceof ApiError ? err.message : '処理できませんでした');
                  } finally {
                    setPending(false);
                  }
                }}
              >
                解決済みにする
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

export { newRequestId };
