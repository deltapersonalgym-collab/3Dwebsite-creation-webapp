'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/Dialog';
import { SettingsSection } from '@/components/Settings';
import { useAction } from '@/components/useAction';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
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
export interface Syncs {
  syncs: Sync[];
  settings: { autoKeys: string[] };
}
export interface SyncFact {
  key: string;
  label: string;
  usedBy: { pageId: string; pageTitle: string }[];
}

const STATUS: Record<Sync['status'], { label: MessageKey; cls: string }> = {
  pending: { label: 'content.factSync.status.pending', cls: 'adm-badge--warn' },
  applied: { label: 'content.factSync.status.applied', cls: '' },
  published: { label: 'content.factSync.status.published', cls: 'adm-badge--ok' },
  dismissed: { label: 'content.factSync.status.dismissed', cls: '' },
  superseded: { label: 'content.factSync.status.superseded', cls: '' },
  reverted: { label: 'content.factSync.status.reverted', cls: '' },
  failed: { label: 'content.factSync.status.failed', cls: 'adm-badge--danger' },
};

/** Takes changed facts over to the published pages: what waits for approval, what goes by itself, what has been done */
export function FactSyncPanel({
  base,
  data,
  facts,
  reload,
  canApprove,
  canPublish,
}: {
  base: string;
  data: Syncs;
  facts: SyncFact[];
  reload: () => Promise<unknown>;
  canApprove: boolean;
  canPublish: boolean;
}) {
  const t = useT();
  const fmt = useFormat();
  const { run, pending: busy, message } = useAction({ reload });
  const { ask, element } = useConfirm();

  async function approve(s: Sync, publish: boolean) {
    const send = (includeDraftChanges: boolean) =>
      apiFetch<{ sync: Sync }>(`${base}/${s.id}/approve`, {
        body: { publish, includeDraftChanges },
      });
    let r: { sync: Sync };
    try {
      r = await send(false);
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'draft_has_unpublished_changes') throw e;
      const yes = await ask({
        title: t('content.factSync.includeDraft.title'),
        text: t('content.factSync.includeDraft.text'),
        action: t('content.factSync.includeDraft.action'),
      });
      if (!yes) return null;
      r = await send(true);
    }
    if (r.sync.error) return r.sync.error.message;
    return r.sync.status === 'published'
      ? t('content.factSync.requested', { number: String(r.sync.publicationNumber) })
      : t('content.factSync.appliedDraft');
  }

  const waiting = data.syncs.filter((s) => s.status === 'pending');
  const done = data.syncs.filter((s) => s.status !== 'pending');

  return (
    <div id="sync" className="fact-sync">
      <SettingsSection title={t('content.factSync.title')} help={t('content.factSync.lead')}>
        {message}
        {waiting.length === 0 && (
          <p className="adm-muted" data-testid="sync-empty">
            {t('content.factSync.empty')}
          </p>
        )}
        {waiting.map((s) => (
          <div key={s.id} className="adm-stack" data-testid="sync-pending">
            {s.changes.length > 0 && (
              <table className="adm-table adm-table--stack fact-sync__changes">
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
                      <td className="adm-muted">{c.pageTitle}</td>
                      <td>{c.label}</td>
                      <td data-label={t('content.factSync.colCurrent')}>
                        <del>{c.from}</del>
                      </td>
                      <td data-label={t('content.factSync.colNext')}>
                        <ins>{c.to}</ins>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {s.reviews.length > 0 && (
              <div className="adm-alert adm-alert--warn">
                <p>{t('content.factSync.reviewsHeading')}</p>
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
              <div className="adm-actions">
                {canPublish && s.changes.length > 0 && (
                  <button
                    type="button"
                    className="adm-btn adm-btn--primary"
                    disabled={busy}
                    onClick={() => run(() => approve(s, true))}
                  >
                    {t('content.factSync.approvePublish')}
                  </button>
                )}
                <button
                  type="button"
                  className="adm-btn"
                  disabled={busy}
                  onClick={() => run(() => approve(s, false))}
                >
                  {s.changes.length > 0
                    ? t('content.factSync.approveDraft')
                    : t('content.factSync.acknowledge')}
                </button>
                <button
                  type="button"
                  className="adm-btn adm-btn--ghost"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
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
        ))}
        {canApprove && canPublish && (
          <AutoScope
            base={base}
            saved={data.settings.autoKeys}
            facts={facts.filter((f) => f.usedBy.length > 0)}
            busy={busy}
            run={run}
          />
        )}
        {done.length > 0 && (
          <details className="adm-fold">
            <summary>{t('content.factSync.historySummary', { count: done.length })}</summary>
            <ul className="adm-items fact-sync__history">
              {done.map((s) => (
                <li key={s.id} data-testid="sync-history">
                  <div>
                    {s.changes
                      .map((c) => `${c.label} ${c.from}→${c.to}`)
                      .join(t('content.shared.listSeparator')) || t('content.factSync.textReview')}
                    <p className="adm-meta">
                      <span className={`adm-badge ${STATUS[s.status].cls}`.trim()}>
                        {t(STATUS[s.status].label)}
                      </span>
                      {s.auto && <span>{t('content.factSync.auto')}</span>}
                      {s.publicationNumber && (
                        <span>
                          {t('content.factSync.publication', {
                            number: String(s.publicationNumber),
                          })}
                        </span>
                      )}
                      <span>{fmt.dateTime(s.decidedAt ?? s.createdAt)}</span>
                    </p>
                    {s.error && <span className="adm-sub">{s.error.message}</span>}
                  </div>
                  {canApprove && (s.status === 'applied' || s.status === 'published') && (
                    <button
                      type="button"
                      className="adm-btn adm-btn--small"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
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
      </SettingsSection>
      {element}
    </div>
  );
}

/** The facts that go to the published pages without anyone approving them */
function AutoScope({
  base,
  saved,
  facts,
  busy,
  run,
}: {
  base: string;
  saved: string[];
  facts: SyncFact[];
  busy: boolean;
  run: ReturnType<typeof useAction>['run'];
}) {
  const t = useT();
  const [draft, setDraft] = useState<string[] | null>(null);
  const keys = draft ?? saved;
  return (
    <details className="adm-fold">
      <summary>{t('content.factSync.autoSummary', { count: saved.length })}</summary>
      <form
        method="post"
        className="adm-stack fact-sync__auto"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await apiFetch(`${base}/settings`, { method: 'PUT', body: { autoKeys: keys } });
            setDraft(null);
            return keys.length > 0
              ? t('content.factSync.autoSaved', { count: keys.length })
              : t('content.factSync.autoCleared');
          });
        }}
      >
        <p className="adm-muted">{t('content.factSync.autoLead')}</p>
        {facts.length === 0 ? (
          <p className="adm-muted">{t('content.factSync.noLinked')}</p>
        ) : (
          <>
            {facts.map((f) => (
              <label key={f.key} className="adm-check">
                <input
                  type="checkbox"
                  checked={keys.includes(f.key)}
                  onChange={(e) =>
                    setDraft(e.target.checked ? [...keys, f.key] : keys.filter((k) => k !== f.key))
                  }
                />
                <span>
                  {f.label} <code>{f.key}</code>
                </span>
              </label>
            ))}
            <button className="adm-btn" type="submit" disabled={busy || draft === null}>
              {t('common.save')}
            </button>
          </>
        )}
      </form>
    </details>
  );
}
