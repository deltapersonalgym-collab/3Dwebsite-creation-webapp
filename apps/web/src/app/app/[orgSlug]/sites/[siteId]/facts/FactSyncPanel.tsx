'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';

interface Change {
  factKey: string;
  factLabel: string;
  pageId: string;
  pageTitle: string;
  sectionId: string;
  rowId: string;
  label: string;
  from: string;
  to: string;
}
interface Review {
  factKey: string;
  factLabel: string;
  pageId: string;
  pageTitle: string;
}
interface Sync {
  id: string;
  status: 'pending' | 'applied' | 'published' | 'dismissed' | 'superseded' | 'reverted' | 'failed';
  auto: boolean;
  changes: Change[];
  reviews: Review[];
  publicationNumber: number | null;
  error: { code: string; message: string } | null;
  createdAt: string;
  decidedAt: string | null;
}
export interface SyncFact {
  key: string;
  label: string;
  status: 'unverified' | 'verified' | 'rejected';
  usedBy: { pageId: string; pageTitle: string }[];
}

const STATUS_LABEL: Record<Sync['status'], string> = {
  pending: '承認待ち',
  applied: '下書きに反映',
  published: '反映して公開',
  dismissed: '見送り',
  superseded: '置き換え',
  reverted: '取り消し済み',
  failed: '反映できず',
};

const fmt = (s: string | null) =>
  s ? new Date(s).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' }) : '';

/**
 * 事業情報の変更を公開ページへ反映する（差分承認・自動反映の範囲・取り消し）。
 * reloadKey が変わると読み直す（事実を確認したとき）。
 */
export function FactSyncPanel({
  orgId,
  siteId,
  facts,
  reloadKey,
  canApprove,
  canPublish,
}: {
  orgId: string;
  siteId: string;
  facts: SyncFact[];
  reloadKey: number;
  canApprove: boolean;
  canPublish: boolean;
}) {
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}/fact-syncs`;
  const [syncs, setSyncs] = useState<Sync[] | null>(null);
  const [autoKeys, setAutoKeys] = useState<string[]>([]);
  const [draftKeys, setDraftKeys] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await apiFetch<{ syncs: Sync[]; settings: { autoKeys: string[] } }>(base);
    setSyncs(r.syncs);
    setAutoKeys(r.settings.autoKeys);
  }, [base]);
  useEffect(() => {
    load().catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'));
  }, [load, reloadKey]);

  async function act(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '失敗しました');
      await load().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  async function approve(s: Sync, publish: boolean) {
    const send = (includeDraftChanges: boolean) =>
      apiFetch<{ sync: Sync }>(`${base}/${s.id}/approve`, {
        body: { publish, includeDraftChanges },
      });
    let r: { sync: Sync };
    try {
      r = await send(false);
    } catch (e) {
      if (
        e instanceof ApiError &&
        e.code === 'draft_has_unpublished_changes' &&
        confirm('下書きに未公開の変更があります。一緒に公開しますか？')
      ) {
        r = await send(true);
      } else throw e;
    }
    if (r.sync.error) return r.sync.error.message;
    return r.sync.status === 'published'
      ? `公開 #${r.sync.publicationNumber} を依頼しました。作成が終わると公開ページに反映されます`
      : '下書きに反映しました。公開画面から公開できます';
  }

  const pending = (syncs ?? []).filter((s) => s.status === 'pending');
  const history = (syncs ?? []).filter((s) => s.status !== 'pending');
  const linkedFacts = facts.filter((f) => f.usedBy.length > 0);
  const keys = draftKeys ?? autoKeys;

  return (
    <section className="adm-card adm-stack fact-sync" aria-label="公開ページへの反映">
      <h2 className="adm-h2">公開ページへの反映</h2>
      <p className="adm-muted">
        確認済みになった事業情報と本文の仕様の値が違うと、変更案を作ります。既定では承認してから反映します（差分承認）。
      </p>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="adm-alert adm-alert--ok">
          {notice}
        </div>
      )}
      {syncs === null ? (
        <p className="adm-muted">読み込み中…</p>
      ) : pending.length === 0 ? (
        <p className="adm-muted" data-testid="sync-empty">
          承認待ちの変更案はありません。
        </p>
      ) : (
        pending.map((s) => (
          <div key={s.id} className="fact-sync__item adm-stack" data-testid="sync-pending">
            {s.changes.length > 0 && (
              <div className="fact-sync__scroll">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th scope="col">ページ</th>
                      <th scope="col">項目</th>
                      <th scope="col">現在</th>
                      <th scope="col">変更後</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.changes.map((c) => (
                      <tr key={c.rowId}>
                        <td>{c.pageTitle}</td>
                        <td>{c.label}</td>
                        <td>
                          <del>{c.from}</del>
                        </td>
                        <td>
                          <ins>{c.to}</ins>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {s.reviews.length > 0 && (
              <div className="adm-alert adm-alert--warn">
                <strong>次のページの文章も確認してください（自動では書き換えません）</strong>
                <ul>
                  {s.reviews.map((r, i) => (
                    <li key={i}>
                      {r.pageTitle}：「{r.factLabel}」を参照しています
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {s.error && <p className="adm-muted">{s.error.message}</p>}
            {canApprove && (
              <div className="adm-row">
                {canPublish && s.changes.length > 0 && (
                  <button
                    className="adm-btn adm-btn--primary"
                    disabled={busy}
                    onClick={() => act(() => approve(s, true))}
                  >
                    承認して公開
                  </button>
                )}
                <button
                  className="adm-btn"
                  disabled={busy}
                  onClick={() => act(() => approve(s, false))}
                >
                  {s.changes.length > 0 ? '承認して下書きに反映' : '確認した'}
                </button>
                <button
                  className="adm-btn"
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      await apiFetch(`${base}/${s.id}/dismiss`, { method: 'POST' });
                      return '変更案を見送りました';
                    })
                  }
                >
                  見送る
                </button>
              </div>
            )}
          </div>
        ))
      )}

      {history.length > 0 && (
        <details>
          <summary>これまでの反映（{history.length}件）</summary>
          <ul className="fact-sync__history">
            {history.map((s) => (
              <li key={s.id} data-testid="sync-history">
                <span className="adm-badge">{STATUS_LABEL[s.status]}</span>
                {s.auto && <span className="adm-badge adm-badge--ok">自動</span>}{' '}
                {s.changes.map((c) => `${c.label} ${c.from}→${c.to}`).join('、') || '文章の確認'}
                {s.publicationNumber && `（公開 #${s.publicationNumber}）`}
                <span className="adm-muted"> {fmt(s.decidedAt ?? s.createdAt)}</span>
                {s.error && <div className="adm-muted">{s.error.message}</div>}
                {canApprove && (s.status === 'applied' || s.status === 'published') && (
                  <button
                    className="adm-btn adm-btn--small"
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        const r = await apiFetch<{
                          sync: Sync & { restoredPublication: boolean };
                        }>(`${base}/${s.id}/revert`, { method: 'POST' });
                        if (r.sync.error) return r.sync.error.message;
                        return r.sync.restoredPublication
                          ? '反映を取り消し、公開ページを反映前に戻しました'
                          : '下書きの反映を取り消しました';
                      })
                    }
                  >
                    取り消す
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {canApprove && canPublish && (
        <details>
          <summary>自動で反映する範囲（{autoKeys.length}項目）</summary>
          <p className="adm-muted">
            選んだ項目だけ、確認済みになったときに承認なしで公開します（本文の仕様の値だけ。文章の確認が必要なとき・下書きに未公開の変更があるときは公開しません）。自動の公開は、この設定を保存した人の権限で行います。
          </p>
          {linkedFacts.length === 0 ? (
            <p className="adm-muted">本文から参照されている事業情報はまだありません。</p>
          ) : (
            <form
              className="adm-stack"
              onSubmit={(e) => {
                e.preventDefault();
                act(async () => {
                  await apiFetch(`${base}/settings`, { method: 'PUT', body: { autoKeys: keys } });
                  setDraftKeys(null);
                  return keys.length > 0
                    ? `${keys.length}項目を自動で反映します`
                    : 'すべて承認してから反映します（差分承認）';
                });
              }}
            >
              {linkedFacts.map((f) => (
                <label key={f.key} className="adm-row">
                  <input
                    type="checkbox"
                    checked={keys.includes(f.key)}
                    onChange={(e) =>
                      setDraftKeys(
                        e.target.checked ? [...keys, f.key] : keys.filter((k) => k !== f.key),
                      )
                    }
                  />
                  {f.label} <code className="adm-muted">{f.key}</code>
                </label>
              ))}
              <div>
                <button className="adm-btn" type="submit" disabled={busy || draftKeys === null}>
                  保存
                </button>
              </div>
            </form>
          )}
        </details>
      )}
    </section>
  );
}
