'use client';

import { useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';

interface AuditEvent {
  id: string;
  createdAt: string;
  action: string;
  label: string;
  actorUserId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  targetType: string;
  targetId: string | null;
  siteName: string | null;
  revisionNumber: number | null;
  data: Record<string, unknown>;
}

interface Page {
  events: AuditEvent[];
  nextCursor: string | null;
  actors: { userId: string; name: string | null; email: string | null }[];
  categories: { key: string; label: string }[];
}

interface Filters {
  category: string;
  actorUserId: string;
  siteId: string;
  from: string;
  to: string;
}

const EMPTY: Filters = { category: '', actorUserId: '', siteId: '', from: '', to: '' };

const time = (iso: string) =>
  new Date(iso).toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

function query(f: Filters, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v) p.set(k, v);
  return p.toString();
}

/** 詳細の主な値（版・公開版・役割など）を短く表示する */
function detail(e: AuditEvent): string {
  const d = e.data as Record<string, unknown>;
  const parts: string[] = [];
  if (e.revisionNumber != null) parts.push(`版 ${e.revisionNumber}`);
  if (e.targetType === 'site' && typeof d.number === 'number') parts.push(`公開 #${d.number}`);
  if (typeof d.role === 'string') parts.push(`役割: ${d.role}`);
  if (typeof d.email === 'string') parts.push(String(d.email));
  if (typeof d.note === 'string' && d.note) parts.push(`「${d.note}」`);
  if (typeof d.approvedBy === 'string') parts.push('承認済みの版');
  return parts.join(' ・ ');
}

export function AuditClient(props: {
  orgId: string;
  initial: Page;
  sites: { id: string; name: string }[];
}) {
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [page, setPage] = useState<Page>(props.initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/v1/orgs/${props.orgId}/audit-events`;

  const load = async (f: Filters, cursor?: string) => {
    setPending(true);
    setError(null);
    try {
      const next = await apiFetch<Page>(`${base}?${query(f, cursor ? { cursor } : {})}`);
      setPage((prev) => (cursor ? { ...next, events: [...prev.events, ...next.events] } : next));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '読み込めませんでした');
    } finally {
      setPending(false);
    }
  };

  const set = (k: keyof Filters, v: string) => {
    const f = { ...filters, [k]: v };
    setFilters(f);
    void load(f);
  };

  return (
    <div className="adm-stack">
      <form
        className="adm-card adm-row"
        style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}
        aria-label="絞り込み"
        onSubmit={(e) => e.preventDefault()}
      >
        <label className="adm-field">
          <span>分類</span>
          <select
            className="adm-input"
            value={filters.category}
            onChange={(e) => set('category', e.target.value)}
          >
            <option value="">すべて</option>
            {page.categories.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="adm-field">
          <span>サイト</span>
          <select
            className="adm-input"
            value={filters.siteId}
            onChange={(e) => set('siteId', e.target.value)}
          >
            <option value="">すべて</option>
            {props.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="adm-field">
          <span>担当者</span>
          <select
            className="adm-input"
            value={filters.actorUserId}
            onChange={(e) => set('actorUserId', e.target.value)}
          >
            <option value="">すべて</option>
            {page.actors.map((a) => (
              <option key={a.userId} value={a.userId}>
                {a.name ?? a.email ?? a.userId}
              </option>
            ))}
          </select>
        </label>
        <label className="adm-field">
          <span>開始日</span>
          <input
            className="adm-input"
            type="date"
            value={filters.from}
            onChange={(e) => set('from', e.target.value)}
          />
        </label>
        <label className="adm-field">
          <span>終了日</span>
          <input
            className="adm-input"
            type="date"
            value={filters.to}
            onChange={(e) => set('to', e.target.value)}
          />
        </label>
        <a className="adm-btn" href={`${base}/csv?${query(filters)}`} data-testid="audit-csv">
          CSV で書き出す
        </a>
      </form>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      <div className="adm-card adm-scroll">
        <table className="adm-table" data-testid="audit-table">
          <thead>
            <tr>
              <th>日時</th>
              <th>担当者</th>
              <th>操作</th>
              <th>サイト</th>
              <th>詳細</th>
            </tr>
          </thead>
          <tbody>
            {page.events.length === 0 && (
              <tr>
                <td colSpan={5} className="adm-muted">
                  該当する記録はありません
                </td>
              </tr>
            )}
            {page.events.map((e) => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{time(e.createdAt)}</td>
                <td>
                  {e.actorName ?? (e.actorUserId ? '（不明）' : 'システム（自動処理）')}
                  {e.actorEmail && (
                    <div className="adm-muted" style={{ fontSize: 12 }}>
                      {e.actorEmail}
                    </div>
                  )}
                </td>
                <td>
                  {e.label}
                  <div className="adm-muted" style={{ fontSize: 12 }}>
                    {e.action}
                  </div>
                </td>
                <td>{e.siteName ?? ''}</td>
                <td>{detail(e)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {page.nextCursor && (
        <div className="adm-row">
          <button
            className="adm-btn"
            disabled={pending}
            onClick={() => load(filters, page.nextCursor!)}
          >
            {pending ? '読み込み中…' : 'さらに読み込む'}
          </button>
        </div>
      )}
    </div>
  );
}
