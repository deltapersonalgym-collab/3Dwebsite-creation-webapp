'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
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
  const t = useT();
  const locale = useLocale();
  /** 種類の表示名をコードから引く（辞書にないものはサーバーの表示名のまま） */
  const categoryLabel = (key: string, fallback: string) => {
    const k = `org.support.categories.${key}` as MessageKey;
    const text = t(k);
    return text === k ? fallback : text;
  };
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
        setLoadError(e instanceof ApiError ? e.message : t('org.support.loadFailed'));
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
            {t('org.support.back')}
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
                  {t(SUPPORT_STATUS[detail.ticket.status].labelKey)}
                </span>
              </div>
              <p className="adm-muted" style={{ margin: 0 }}>
                {t('org.support.received', {
                  category: categoryLabel(detail.ticket.category, detail.ticket.categoryLabel),
                  date: supportTime(detail.ticket.createdAt, locale),
                })}
              </p>
              <SupportThread
                messages={detail.messages}
                status={detail.ticket.status}
                replyLabel={
                  detail.ticket.status === 'closed'
                    ? t('org.support.replyReopen')
                    : t('org.support.reply')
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
              {t('org.support.newHeading')}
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
                  setNotice(t('org.support.created'));
                  await reloadList();
                  await open(r.ticket.id);
                } catch (err) {
                  setFormError(err instanceof ApiError ? err.message : t('org.support.sendFailed'));
                } finally {
                  setPending(false);
                }
              }}
            >
              <label className="adm-field">
                <span>{t('org.support.category')}</span>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                >
                  {Object.entries(categories).map(([k, v]) => (
                    <option key={k} value={k}>
                      {categoryLabel(k, v)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="adm-field">
                <span>{t('org.support.subject')}</span>
                <input
                  value={form.subject}
                  onChange={(e) => setForm({ ...form, subject: e.target.value })}
                  required
                  maxLength={120}
                />
              </label>
              <label className="adm-field">
                <span>{t('org.support.body')}</span>
                <textarea
                  value={form.body}
                  onChange={(e) => setForm({ ...form, body: e.target.value })}
                  required
                  maxLength={10000}
                />
              </label>
              <p className="adm-muted" style={{ margin: 0 }}>
                {t('org.support.privacy')}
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
                {pending ? t('org.support.sending') : t('org.support.send')}
              </button>
            </form>
          </section>

          <section className="adm-card" aria-labelledby="support-list">
            <h2 id="support-list" className="adm-h2">
              {seesAll ? t('org.support.orgTickets') : t('org.support.myTickets')}
            </h2>
            {tickets.length === 0 ? (
              <p className="adm-muted" style={{ margin: 0 }}>
                {t('org.support.empty')}
              </p>
            ) : (
              <table className="adm-table ext-table">
                <thead>
                  <tr>
                    <th>{t('org.support.subject')}</th>
                    <th>{t('org.support.category')}</th>
                    {seesAll && <th>{t('org.support.createdBy')}</th>}
                    <th>{t('org.support.status')}</th>
                    <th>{t('org.support.updated')}</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.map((ticket) => (
                    <tr key={ticket.id}>
                      <td data-label={t('org.support.subject')}>
                        <a
                          href={`/app/${orgSlug}/support?ticket=${ticket.id}`}
                          onClick={(e) => {
                            e.preventDefault();
                            void open(ticket.id);
                          }}
                        >
                          {ticket.subject}
                        </a>
                      </td>
                      <td data-label={t('org.support.category')}>
                        {categoryLabel(ticket.category, ticket.categoryLabel)}
                      </td>
                      {seesAll && (
                        <td data-label={t('org.support.createdBy')}>
                          {ticket.createdByName ?? '—'}
                        </td>
                      )}
                      <td data-label={t('org.support.status')}>
                        <span className={`adm-badge ${SUPPORT_STATUS[ticket.status].cls}`}>
                          {t(SUPPORT_STATUS[ticket.status].labelKey)}
                        </span>
                      </td>
                      <td data-label={t('org.support.updated')}>
                        {supportTime(ticket.lastMessageAt, locale)}
                      </td>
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
