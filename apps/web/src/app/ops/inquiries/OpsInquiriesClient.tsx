'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Notice } from '@/components/Notice';
import { Skeleton } from '@/components/Skeleton';
import { formatDateTime } from '@/i18n/format';
import { UI_LOCALE_LABELS, type UiLocale } from '@/i18n/locales';
import { apiFetch, ApiError } from '@/lib/api-client';

type Status = 'new' | 'contacted' | 'closed';
interface Inquiry {
  id: string;
  company: string;
  name: string;
  email: string;
  message: string;
  locale: UiLocale;
  status: Status;
  handledByName: string | null;
  createdAt: string;
  purgeAfter: string;
}
type Filter = Status | 'all';

const STATUS: Record<Status, { label: string; action: string; badge: string }> = {
  new: { label: '未対応', action: '未対応に戻す', badge: 'adm-badge--warn' },
  contacted: { label: '返信済み', action: '返信済みにする', badge: 'adm-badge--ok' },
  closed: { label: '終了', action: '終了にする', badge: '' },
};
const FILTERS: Filter[] = ['new', 'contacted', 'closed', 'all'];
const message = (e: unknown) =>
  e instanceof ApiError ? e.message : '処理できませんでした。時間をおいて再試行してください';

export function OpsInquiriesClient() {
  // The mail about a new inquiry links to it. It may have another status by now
  const [linked, setLinked] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [list, setList] = useState<{ inquiries: Inquiry[]; counts: Record<string, number> } | null>(
    null,
  );
  const [deleting, setDeleting] = useState<Inquiry | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrolled = useRef(false);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('inquiry');
    setLinked(id);
    setFilter(id ? 'all' : 'new');
  }, []);
  const load = useCallback(async (f: Filter) => {
    try {
      setList(await apiFetch(`/api/v1/ops/inquiries?status=${f}`));
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, []);
  useEffect(() => {
    if (filter) void load(filter);
  }, [filter, load]);
  useEffect(() => {
    if (!list || !linked || scrolled.current) return;
    scrolled.current = true;
    document.getElementById(`inquiry-${linked}`)?.scrollIntoView();
  }, [list, linked]);

  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    try {
      await run();
      await load(filter ?? 'new');
      setDeleting(null);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="adm-tabs" role="group" aria-label="状態で絞り込む">
        {FILTERS.map((f) => (
          <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f === 'all' ? 'すべて' : STATUS[f].label}
            {f !== 'all' && list && <span className="adm-tabs__count">{list.counts[f] ?? 0}</span>}
          </button>
        ))}
      </div>
      {error && !deleting && <Notice kind="error">{error}</Notice>}
      {!list && !error && <Skeleton label="読み込み中" tall />}
      {list?.inquiries.length === 0 && <p className="adm-empty">該当する相談はありません</p>}
      {list?.inquiries.map((i) => (
        <article
          key={i.id}
          id={`inquiry-${i.id}`}
          className="adm-setting ops-inquiry"
          aria-labelledby={`inquiry-${i.id}-title`}
          data-testid="inquiry"
        >
          <div className="adm-setting__head">
            <h2 id={`inquiry-${i.id}-title`} className="adm-h2">
              {i.company}
            </h2>
            <span className={`adm-badge ${STATUS[i.status].badge}`}>{STATUS[i.status].label}</span>
            <p>{i.name}</p>
            <p>
              <a href={`mailto:${i.email}`}>{i.email}</a>
            </p>
          </div>
          <div className="adm-setting__body">
            <p className="support__msg">{i.message}</p>
            <p className="adm-meta">
              <span>{formatDateTime(i.createdAt, 'ja', { style: 'medium' })}に受付</span>
              <span>{formatDateTime(i.purgeAfter, 'ja', { dateOnly: true })}に削除</span>
              <span>表示言語は{UI_LOCALE_LABELS[i.locale]}</span>
              {i.handledByName && <span>{i.handledByName}が状態を変更</span>}
            </p>
            <div className="adm-row">
              {(Object.keys(STATUS) as Status[])
                .filter((s) => s !== i.status)
                .map((s) => (
                  <button
                    key={s}
                    className="adm-btn adm-btn--small"
                    disabled={busy}
                    onClick={() =>
                      void act(() =>
                        apiFetch(`/api/v1/ops/inquiries/${i.id}`, {
                          method: 'PATCH',
                          body: { status: s },
                        }),
                      )
                    }
                  >
                    {STATUS[s].action}
                  </button>
                ))}
              <button
                className="adm-btn adm-btn--small adm-btn--ghost adm-btn--danger"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setDeleting(i);
                }}
              >
                削除
              </button>
            </div>
          </div>
        </article>
      ))}
      {deleting && (
        <Dialog
          title={`「${deleting.company}」の相談を削除しますか？`}
          locked={busy}
          onClose={() => setDeleting(null)}
        >
          <div className="adm-stack">
            <p className="adm-dialog__text">
              元に戻せません。返信が必要なときは、先に連絡先を控えてください。
            </p>
            {error && (
              <div role="alert" className="adm-alert adm-alert--error">
                {error}
              </div>
            )}
            <div className="adm-actions">
              <button
                className="adm-btn adm-btn--danger"
                disabled={busy}
                onClick={() =>
                  void act(() =>
                    apiFetch(`/api/v1/ops/inquiries/${deleting.id}`, { method: 'DELETE' }),
                  )
                }
              >
                削除する
              </button>
              <button
                className="adm-btn"
                disabled={busy}
                data-autofocus
                onClick={() => setDeleting(null)}
              >
                削除しない
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
