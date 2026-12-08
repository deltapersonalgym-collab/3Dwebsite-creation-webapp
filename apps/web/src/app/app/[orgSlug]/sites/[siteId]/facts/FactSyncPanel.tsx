'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';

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

const STATUS_LABEL: Record<Sync['status'], MessageKey> = {
  pending: 'content.factSync.status.pending',
  applied: 'content.factSync.status.applied',
  published: 'content.factSync.status.published',
  dismissed: 'content.factSync.status.dismissed',
  superseded: 'content.factSync.status.superseded',
  reverted: 'content.factSync.status.reverted',
  failed: 'content.factSync.status.failed',
};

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
  const t = useT();
  const format = useFormat();
  const fmt = (s: string | null) => (s ? format.dateTime(s, { style: 'short' }) : '');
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
    load().catch((e) =>
      setError(e instanceof ApiError ? e.message : t('content.shared.loadFailed')),
    );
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
      setError(e instanceof ApiError ? e.message : t('content.shared.failed'));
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
        confirm(t('content.factSync.confirmIncludeDraft'))
      ) {
        r = await send(true);
      } else throw e;
    }
    if (r.sync.error) return r.sync.error.message;
    return r.sync.status === 'published'
      ? t('content.factSync.requested', { number: String(r.sync.publicationNumber) })
      : t('content.factSync.appliedDraft');
  }

  const pending = (syncs ?? []).filter((s) => s.status === 'pending');
  const history = (syncs ?? []).filter((s) => s.status !== 'pending');
  const linkedFacts = facts.filter((f) => f.usedBy.length > 0);
  const keys = draftKeys ?? autoKeys;

  return (
    <section className="adm-card adm-stack fact-sync" aria-label={t('content.factSync.title')}>
      <h2 className="adm-h2">{t('content.factSync.title')}</h2>
      <p className="adm-muted">{t('content.factSync.lead')}</p>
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
        <p className="adm-muted">{t('common.loading')}</p>
      ) : pending.length === 0 ? (
        <p className="adm-muted" data-testid="sync-empty">
          {t('content.factSync.empty')}
        </p>
      ) : (
        pending.map((s) => (
          <div key={s.id} className="fact-sync__item adm-stack" data-testid="sync-pending">
            {s.changes.length > 0 && (
              <div className="fact-sync__scroll">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('content.factSync.colPage')}</th>
                      <th scope="col">{t('content.factSync.colItem')}</th>
                      <th scope="col">{t('content.factSync.colCurrent')}</th>
                      <th scope="col">{t('content.factSync.colNext')}</th>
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
                <strong>{t('content.factSync.reviewsHeading')}</strong>
                <ul>
                  {s.reviews.map((r, i) => (
                    <li key={i}>
                      {t('content.factSync.reviewItem', { page: r.pageTitle, fact: r.factLabel })}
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
                    {t('content.factSync.approvePublish')}
                  </button>
                )}
                <button
                  className="adm-btn"
                  disabled={busy}
                  onClick={() => act(() => approve(s, false))}
                >
                  {s.changes.length > 0
                    ? t('content.factSync.approveDraft')
                    : t('content.factSync.acknowledge')}
                </button>
                <button
                  className="adm-btn"
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      await apiFetch(`${base}/${s.id}/dismiss`, { method: 'POST' });
                      return t('content.factSync.dismissed');
                    })
                  }
                >
                  {t('content.factSync.dismiss')}
                </button>
              </div>
            )}
          </div>
        ))
      )}

      {history.length > 0 && (
        <details>
          <summary>{t('content.factSync.historySummary', { count: history.length })}</summary>
          <ul className="fact-sync__history">
            {history.map((s) => (
              <li key={s.id} data-testid="sync-history">
                <span className="adm-badge">{t(STATUS_LABEL[s.status])}</span>
                {s.auto && (
                  <span className="adm-badge adm-badge--ok">{t('content.factSync.auto')}</span>
                )}{' '}
                {s.changes
                  .map((c) => `${c.label} ${c.from}→${c.to}`)
                  .join(t('content.shared.listSeparator')) || t('content.factSync.textReview')}
                {s.publicationNumber &&
                  t('content.factSync.publication', { number: String(s.publicationNumber) })}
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
                          ? t('content.factSync.reverted')
                          : t('content.factSync.revertedDraft');
                      })
                    }
                  >
                    {t('content.factSync.revert')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {canApprove && canPublish && (
        <details>
          <summary>{t('content.factSync.autoSummary', { count: autoKeys.length })}</summary>
          <p className="adm-muted">{t('content.factSync.autoLead')}</p>
          {linkedFacts.length === 0 ? (
            <p className="adm-muted">{t('content.factSync.noLinked')}</p>
          ) : (
            <form
              className="adm-stack"
              onSubmit={(e) => {
                e.preventDefault();
                act(async () => {
                  await apiFetch(`${base}/settings`, { method: 'PUT', body: { autoKeys: keys } });
                  setDraftKeys(null);
                  return keys.length > 0
                    ? t('content.factSync.autoSaved', { count: keys.length })
                    : t('content.factSync.autoCleared');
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
                  {t('common.save')}
                </button>
              </div>
            </form>
          )}
        </details>
      )}
    </section>
  );
}
