'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { Notice } from '@/components/Notice';
import { Skeleton } from '@/components/Skeleton';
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
      <>
        <button
          className="adm-link adm-back"
          onClick={() => {
            void open(null);
            void loadList(filter);
          }}
        >
          一覧に戻る
        </button>
        {error && <Notice kind="error">{error}</Notice>}
        {!detail && <h1 className="adm-h1">問い合わせ対応</h1>}
        {!detail && !error && <Skeleton label="読み込み中" tall />}
        {detail && (
          <>
            <div className="adm-titlerow">
              <h1 className="adm-h1">{detail.ticket.subject}</h1>
              <span className={`adm-badge ${SUPPORT_STATUS[detail.ticket.status].cls}`}>
                {OPS_STATUS[detail.ticket.status]}
              </span>
            </div>
            <p className="adm-meta">
              <a href={`/ops/customers?org=${detail.ticket.org.id}`}>{detail.ticket.org.name}</a>
              <span>{detail.ticket.categoryLabel}</span>
              <span>{supportTime(detail.ticket.createdAt)}に受付</span>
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
      </>
    );

  return (
    <>
      <div className="adm-pagehead">
        <div>
          <h1 className="adm-h1">問い合わせ対応</h1>
          <p className="adm-muted">顧客の画面では、返信した人を「運営チーム」と表示します。</p>
        </div>
      </div>
      <div className="adm-tabs" role="group" aria-label="状態で絞り込む">
        {FILTERS.map((f) => (
          <button key={f.key} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
            {f.key !== 'all' && list && (
              <span className="adm-tabs__count">{list.counts[f.key] ?? 0}</span>
            )}
          </button>
        ))}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {!list && !error && <Skeleton label="読み込み中" rows={5} />}
      {list?.tickets.length === 0 && <p className="adm-empty">該当する問い合わせはありません</p>}
      {!!list?.tickets.length && (
        <table className="adm-table adm-table--stack">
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
                <td>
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
    </>
  );
}
