'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { SamePageLink } from '@/components/SamePageLink';
import {
  SUPPORT_STATUS,
  SupportThread,
  supportTime,
  type SupportMessage,
  type SupportStatus,
} from '@/components/SupportThread';
import { useData, Waiting } from '@/components/useData';
import { apiFetch } from '@/lib/api-client';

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
const API = '/api/v1/ops/support/tickets';
const OPS_STATUS: Record<SupportStatus, string> = {
  open: '対応待ち',
  answered: '返信済み',
  closed: '解決済み',
};

/** The address says which request is open */
export function OpsSupportClient() {
  const id = useSearchParams().get('ticket');
  const [filter, setFilter] = useState<Filter>('open');
  return id ? <Ticket key={id} id={id} /> : <Tickets filter={filter} onFilter={setFilter} />;
}

function Ticket({ id }: { id: string }) {
  const at = `${API}/${encodeURIComponent(id)}`;
  const thread = useData<{ ticket: OpsTicket; messages: SupportMessage[] }>(at);
  const back = (
    <SamePageLink className="adm-link adm-back" href="/ops/support">
      一覧に戻る
    </SamePageLink>
  );
  if (!thread.data)
    return (
      <>
        {back}
        <h1 className="adm-h1">問い合わせ対応</h1>
        <Waiting on={[thread]} tall />
      </>
    );
  const { ticket, messages } = thread.data;
  return (
    <>
      {back}
      <div className="adm-titlerow">
        <h1 className="adm-h1">{ticket.subject}</h1>
        <span className={`adm-badge ${SUPPORT_STATUS[ticket.status].cls}`}>
          {OPS_STATUS[ticket.status]}
        </span>
      </div>
      <p className="adm-meta">
        <a href={`/ops/customers?org=${ticket.org.id}`}>{ticket.org.name}</a>
        <span>{ticket.categoryLabel}</span>
        <span>{supportTime(ticket.createdAt)}に受付</span>
      </p>
      <SupportThread
        messages={messages}
        status={ticket.status}
        replyLabel="返信（作成者にメールで届きます）"
        closedNote="解決済みです。顧客が返信すると、再び対応待ちになります。"
        onReply={async (body, requestId) =>
          thread.set(await apiFetch(`${at}/messages`, { body: { body, requestId } }))
        }
        onClose={async () => thread.set(await apiFetch(`${at}/close`, { body: {} }))}
      />
    </>
  );
}

function Tickets({ filter, onFilter }: { filter: Filter; onFilter: (f: Filter) => void }) {
  const list = useData<{ tickets: OpsTicket[]; counts: Record<string, number> }>(
    `${API}?status=${filter}`,
  );
  const tickets = list.failed ? null : list.data?.tickets;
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
          <button key={f.key} aria-pressed={filter === f.key} onClick={() => onFilter(f.key)}>
            {f.label}
            {f.key !== 'all' && list.data && (
              <span className="adm-tabs__count">{list.data.counts[f.key] ?? 0}</span>
            )}
          </button>
        ))}
      </div>
      {!tickets ? (
        <Waiting on={[list]} rows={5} />
      ) : tickets.length === 0 ? (
        <p className="adm-empty">該当する問い合わせはありません</p>
      ) : (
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
            {tickets.map((t) => (
              <tr key={t.id}>
                <td>
                  <SamePageLink href={`/ops/support?ticket=${t.id}`}>{t.subject}</SamePageLink>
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
