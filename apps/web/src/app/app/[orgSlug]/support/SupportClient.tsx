'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import {
  newRequestId,
  SUPPORT_STATUS,
  SupportThread,
  supportTime,
  type SupportMessage,
  type SupportStatus,
} from '@/components/SupportThread';

export interface TicketSummary {
  id: string;
  category: string;
  categoryLabel: string;
  subject: string;
  status: SupportStatus;
  createdAt: string;
  lastMessageAt: string;
  createdByName: string | null;
}

export function SupportClient({
  orgId,
  orgSlug,
  seesAll,
  categories,
  initial,
}: {
  orgId: string;
  orgSlug: string;
  seesAll: boolean;
  categories: Record<string, string>;
  initial: TicketSummary[];
}) {
  const base = `/api/v1/orgs/${orgId}/support/tickets`;
  const [tickets, setTickets] = useState(initial);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    ticket: TicketSummary;
    messages: SupportMessage[];
  } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({ category: 'technical', subject: '', body: '' });
  const [requestId, setRequestId] = useState(newRequestId);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reloadList = useCallback(
    async () => setTickets((await apiFetch<{ tickets: TicketSummary[] }>(base)).tickets),
    [base],
  );

  const open = useCallback(
    async (id: string | null) => {
      setOpenId(id);
      setDetail(null);
      setLoadError(null);
      const url = id ? `/app/${orgSlug}/support?ticket=${id}` : `/app/${orgSlug}/support`;
      window.history.replaceState(null, '', url);
      if (!id) return;
      try {
        setDetail(await apiFetch(`${base}/${id}`));
      } catch (e) {
        setLoadError(e instanceof ApiError ? e.message : '読み込めませんでした');
      }
    },
    [base, orgSlug],
  );

  // メールのリンク（?ticket=）から開いたとき
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('ticket');
    if (id) void open(id);
  }, [open]);

  return (
    <div className="adm-stack">
      {notice && (
        <div role="status" className="adm-alert adm-alert--ok">
          {notice}
        </div>
      )}
      {openId ? (
        <section className="adm-card adm-stack" aria-labelledby="support-ticket">
          <button
            className="adm-btn adm-btn--small"
            style={{ justifySelf: 'start' }}
            onClick={() => void open(null)}
          >
            ← 一覧に戻る
          </button>
          {loadError && (
            <div role="alert" className="adm-alert adm-alert--error">
              {loadError}
            </div>
          )}
          {detail && (
            <>
              <div className="adm-row" style={{ justifyContent: 'space-between' }}>
                <h2 id="support-ticket" className="adm-h2" style={{ margin: 0 }}>
                  {detail.ticket.subject}
                </h2>
                <span className={`adm-badge ${SUPPORT_STATUS[detail.ticket.status].cls}`}>
                  {SUPPORT_STATUS[detail.ticket.status].label}
                </span>
              </div>
              <p className="adm-muted" style={{ margin: 0 }}>
                {detail.ticket.categoryLabel}・{supportTime(detail.ticket.createdAt)} に受付
              </p>
              <SupportThread
                messages={detail.messages}
                status={detail.ticket.status}
                replyLabel={
                  detail.ticket.status === 'closed'
                    ? '返信する（解決済みの問い合わせを再び開きます）'
                    : '返信する'
                }
                closedNote={null}
                onReply={async (body, rid) => {
                  setDetail(
                    await apiFetch(`${base}/${detail.ticket.id}/messages`, {
                      body: { body, requestId: rid },
                    }),
                  );
                  await reloadList();
                }}
                onClose={async () => {
                  setDetail(await apiFetch(`${base}/${detail.ticket.id}/close`, { body: {} }));
                  await reloadList();
                }}
              />
            </>
          )}
        </section>
      ) : (
        <>
          <section className="adm-card" aria-labelledby="support-new">
            <h2 id="support-new" className="adm-h2">
              運営チームに問い合わせる
            </h2>
            <form
              className="adm-stack"
              onSubmit={async (e) => {
                e.preventDefault();
                setPending(true);
                setFormError(null);
                try {
                  const r = await apiFetch<{ ticket: TicketSummary }>(base, {
                    body: { ...form, requestId },
                  });
                  setForm({ category: form.category, subject: '', body: '' });
                  setRequestId(newRequestId());
                  setNotice('問い合わせを受け付けました。返信はメールでもお知らせします。');
                  await reloadList();
                  await open(r.ticket.id);
                } catch (err) {
                  setFormError(
                    err instanceof ApiError
                      ? err.message
                      : '送信できませんでした。再度お試しください',
                  );
                } finally {
                  setPending(false);
                }
              }}
            >
              <label className="adm-field">
                <span>種類</span>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                >
                  {Object.entries(categories).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="adm-field">
                <span>件名</span>
                <input
                  value={form.subject}
                  onChange={(e) => setForm({ ...form, subject: e.target.value })}
                  required
                  maxLength={120}
                />
              </label>
              <label className="adm-field">
                <span>内容</span>
                <textarea
                  value={form.body}
                  onChange={(e) => setForm({ ...form, body: e.target.value })}
                  required
                  maxLength={10000}
                />
              </label>
              <p className="adm-muted" style={{ margin: 0 }}>
                パスワードやカード番号は書かないでください。問い合わせは、あなたと組織の所有者・管理者が見られます。
              </p>
              {formError && (
                <div role="alert" className="adm-alert adm-alert--error">
                  {formError}
                </div>
              )}
              <button
                className="adm-btn adm-btn--primary"
                style={{ justifySelf: 'start' }}
                disabled={pending}
              >
                {pending ? '送信中…' : '送信する'}
              </button>
            </form>
          </section>

          <section className="adm-card" aria-labelledby="support-list">
            <h2 id="support-list" className="adm-h2">
              {seesAll ? '組織の問い合わせ' : 'あなたの問い合わせ'}
            </h2>
            {tickets.length === 0 ? (
              <p className="adm-muted" style={{ margin: 0 }}>
                まだ問い合わせはありません。
              </p>
            ) : (
              <table className="adm-table ext-table">
                <thead>
                  <tr>
                    <th>件名</th>
                    <th>種類</th>
                    {seesAll && <th>作成者</th>}
                    <th>状態</th>
                    <th>最終更新</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.map((t) => (
                    <tr key={t.id}>
                      <td data-label="件名">
                        <a
                          href={`/app/${orgSlug}/support?ticket=${t.id}`}
                          onClick={(e) => {
                            e.preventDefault();
                            void open(t.id);
                          }}
                        >
                          {t.subject}
                        </a>
                      </td>
                      <td data-label="種類">{t.categoryLabel}</td>
                      {seesAll && <td data-label="作成者">{t.createdByName ?? '—'}</td>}
                      <td data-label="状態">
                        <span className={`adm-badge ${SUPPORT_STATUS[t.status].cls}`}>
                          {SUPPORT_STATUS[t.status].label}
                        </span>
                      </td>
                      <td data-label="最終更新">{supportTime(t.lastMessageAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
