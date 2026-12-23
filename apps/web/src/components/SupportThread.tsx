'use client';

import { useState } from 'react';
import { useLocale, useT } from '@/i18n/client';
import { formatDateTime } from '@/i18n/format';
import type { UiLocale } from '@/i18n/locales';
import type { MessageKey } from '@/i18n/t';
import { ApiError } from '@/lib/api-client';

export interface SupportMessage {
  id: string;
  authorKind: 'customer' | 'operator';
  authorName: string;
  body: string;
  createdAt: string;
}
export type SupportStatus = 'open' | 'answered' | 'closed';

/** 状態ごとの表示名（辞書のキー）と見た目 */
export const SUPPORT_STATUS: Record<SupportStatus, { labelKey: MessageKey; cls: string }> = {
  open: { labelKey: 'org.support.statuses.open', cls: 'adm-badge--warn' },
  answered: { labelKey: 'org.support.statuses.answered', cls: 'adm-badge--ok' },
  closed: { labelKey: 'org.support.statuses.closed', cls: '' },
};

/** 日時（日本時間）。locale を省くと日本語で表示する */
export const supportTime = (s: string, locale: UiLocale = 'ja') =>
  formatDateTime(s, locale, { style: 'medium' });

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
  const t = useT();
  const locale = useLocale();
  const [body, setBody] = useState('');
  const [requestId, setRequestId] = useState(newRequestId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <ol className="support__thread" aria-label={t('org.support.thread')}>
        {messages.map((m) => (
          <li
            key={m.id}
            className={`support__item${m.authorKind === 'operator' ? ' support__msg--operator' : ''}`}
          >
            <div className="support__who">
              <strong>
                {m.authorKind === 'operator' ? t('org.support.operator') : m.authorName}
              </strong>
              <time className="adm-meta" dateTime={m.createdAt}>
                {supportTime(m.createdAt, locale)}
              </time>
            </div>
            <p className="support__msg">{m.body}</p>
          </li>
        ))}
      </ol>
      {closedNote && status === 'closed' ? (
        <div className="support__reply">
          <p className="adm-muted support__msg">{closedNote}</p>
        </div>
      ) : (
        <form
          className="support__reply"
          onSubmit={async (e) => {
            e.preventDefault();
            setPending(true);
            setError(null);
            try {
              await onReply(body, requestId);
              setBody('');
              setRequestId(newRequestId());
            } catch (err) {
              setError(err instanceof ApiError ? err.message : t('org.support.sendFailed'));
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
              rows={5}
            />
          </label>
          {error && (
            <div role="alert" className="adm-alert adm-alert--error">
              {error}
            </div>
          )}
          <div className="adm-actions">
            <button className="adm-btn adm-btn--primary" disabled={pending || !body.trim()}>
              {pending ? t('org.support.sending') : t('org.support.send')}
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
                    setError(err instanceof ApiError ? err.message : t('org.support.closeFailed'));
                  } finally {
                    setPending(false);
                  }
                }}
              >
                {t('org.support.close')}
              </button>
            )}
          </div>
        </form>
      )}
    </>
  );
}

export { newRequestId };
