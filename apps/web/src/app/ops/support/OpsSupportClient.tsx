'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import {
  SUPPORT_STATUS,
  SupportThread,
  supportTime,
  type SupportMessage,
  type SupportStatus,
} from '@/components/SupportThread';

interface OpsTicket {
  id: string;
  categoryLabel: string;
  subject: string;
  status: SupportStatus;
  createdAt: string;
  lastMessageAt: string;
  org: { id: string; name: string; slug: string };
}
type Filter = 'open' | 'answered' | 'closed' | 'all';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'open', label: '対応待ち' },
  { key: 'answered', label: '返信済み' },
  { key: 'closed', label: '解決済み' },
  { key: 'all', label: 'すべて' },
];
const OPS_STATUS: Record<SupportStatus, string> = {
  open: '対応待ち',
  answered: '返信済み',
  closed: '解決済み',
};

export function OpsSupportClient() {
  const [filter, setFilter] = useState<Filter>('open');
  const [list, setList] = useState<{ tickets: OpsTicket[]; counts: Record<string, number> } | null>(
    null,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ ticket: OpsTicket; messages: SupportMessage[] } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async (f: Filter) => {
    try {
      setList(await apiFetch(`/api/v1/ops/support/tickets?status=${f}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '読み込めませんでした');
    }
  }, []);

  const open = useCallback(async (id: string | null) => {
    setSelected(id);
    setDetail(null);
    setError(null);
    window.history.replaceState(null, '', id ? `/ops/support?ticket=${id}` : '/ops/support');
    if (!id) return;
    try {
      setDetail(await apiFetch(`/api/v1/ops/support/tickets/${id}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '読み込めませんでした');
    }
  }, []);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('ticket');
    if (id) void open(id);
  }, [open]);
  useEffect(() => {
    void loadList(filter);
  }, [filter, loadList]);

  if (selected)
    return (
      <section className="adm-card adm-stack" aria-labelledby="ops-ticket">
        <button
          className="adm-btn adm-btn--small"
          style={{ justifySelf: 'start' }}
          onClick={() => {
            void open(null);
            void loadList(filter);
          }}
        >
          ← 一覧に戻る
        </button>
        {error && (
          <div role="alert" className="adm-alert adm-alert--error">
            {error}
          </div>
        )}
        {detail && (
          <>
            <div className="adm-row" style={{ justifyContent: 'space-between' }}>
              <h2 id="ops-ticket" className="adm-h2" style={{ margin: 0 }}>
                {detail.ticket.subject}
              </h2>
              <span className={`adm-badge ${SUPPORT_STATUS[detail.ticket.status].cls}`}>
                {OPS_STATUS[detail.ticket.status]}
              </span>
            </div>
            <p className="adm-muted" style={{ margin: 0 }}>
              <a href={`/ops/customers?org=${detail.ticket.org.id}`}>{detail.ticket.org.name}</a>・
              {detail.ticket.categoryLabel}・{supportTime(detail.ticket.createdAt)} に受付
            </p>
            <SupportThread
              messages={detail.messages}
              status={detail.ticket.status}
              replyLabel="返信（作成者にメールで届きます）"
              closedNote="解決済みです。顧客が返信すると、再び対応待ちになります。"
              onReply={async (body, requestId) => {
                setDetail(
                  await apiFetch(`/api/v1/ops/support/tickets/${detail.ticket.id}/messages`, {
                    body: { body, requestId },
                  }),
                );
              }}
              onClose={async () => {
                setDetail(
                  await apiFetch(`/api/v1/ops/support/tickets/${detail.ticket.id}/close`, {
                    body: {},
                  }),
                );
              }}
            />
          </>
        )}
      </section>
    );

  return (
    <div className="adm-stack">
      <div className="adm-row" role="group" aria-label="状態で絞り込む">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            className={`adm-btn adm-btn--small${filter === f.key ? ' adm-btn--primary' : ''}`}
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
            {f.key !== 'all' && list ? `（${list.counts[f.key] ?? 0}）` : ''}
          </button>
        ))}
      </div>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      {list && (
        <div className="adm-card">
          {list.tickets.length === 0 ? (
            <p className="adm-muted" style={{ margin: 0 }}>
              該当する問い合わせはありません
            </p>
          ) : (
            <table className="adm-table ext-table">
              <thead>
                <tr>
                  <th>件名</th>
                  <th>組織</th>
                  <th>種類</th>
                  <th>状態</th>
                  <th>最終更新</th>
                </tr>
              </thead>
              <tbody>
                {list.tickets.map((t) => (
                  <tr key={t.id}>
                    <td data-label="件名">
                      <a
                        href={`/ops/support?ticket=${t.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          void open(t.id);
                        }}
                      >
                        {t.subject}
                      </a>
                    </td>
                    <td data-label="組織">{t.org.name}</td>
                    <td data-label="種類">{t.categoryLabel}</td>
                    <td data-label="状態">
                      <span className={`adm-badge ${SUPPORT_STATUS[t.status].cls}`}>
                        {OPS_STATUS[t.status]}
                      </span>
                    </td>
                    <td data-label="最終更新">{supportTime(t.lastMessageAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
