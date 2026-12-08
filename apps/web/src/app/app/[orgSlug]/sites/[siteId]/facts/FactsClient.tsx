'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import type { Translate } from '@/i18n/t';
import { FactSyncPanel } from './FactSyncPanel';

type Category =
  | 'company'
  | 'contact'
  | 'location'
  | 'audience'
  | 'offering'
  | 'goal'
  | 'proof'
  | 'pricing'
  | 'other';
interface Fact {
  id: string;
  key: string;
  category: Category;
  label: string;
  value: string;
  source: 'user' | 'document' | 'website' | 'ai_suggested';
  sourceDetail: string | null;
  status: 'unverified' | 'verified' | 'rejected';
  version: number;
  usedBy: { pageId: string; pageTitle: string }[];
}

const SOURCE_LABELS = {
  user: 'content.facts.source.user',
  document: 'content.facts.source.document',
  website: 'content.facts.source.website',
  ai_suggested: 'content.facts.source.ai_suggested',
} as const;
const STATUS = {
  unverified: { label: 'content.facts.status.unverified', cls: 'adm-badge--warn' },
  verified: { label: 'content.facts.status.verified', cls: 'adm-badge--ok' },
  rejected: { label: 'content.facts.status.rejected', cls: 'adm-badge--danger' },
} as const;

interface SyncResult {
  status: string;
  auto: boolean;
  publicationNumber: number | null;
  error: { message: string } | null;
}

/** 確認した結果、公開ページへの反映がどうなったか */
function syncNotice(t: Translate, label: string, sync: SyncResult | null): string {
  if (!sync) return t('content.facts.notice.verified', { label });
  if (sync.error)
    return t('content.facts.notice.verifiedWithError', { label, message: sync.error.message });
  if (sync.status === 'published')
    return t('content.facts.notice.published', {
      label,
      number: String(sync.publicationNumber),
    });
  if (sync.status === 'applied') return t('content.facts.notice.applied', { label });
  return t('content.facts.notice.proposed', { label });
}

export function FactsClient({
  orgId,
  siteId,
  canEdit,
  canVerify,
  canApprove,
  canPublish,
  categoryLabels,
}: {
  orgId: string;
  siteId: string;
  canEdit: boolean;
  canVerify: boolean;
  canApprove: boolean;
  canPublish: boolean;
  categoryLabels: Record<Category, string>;
}) {
  const t = useT();
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}/facts`;
  const [facts, setFacts] = useState<Fact[] | null>(null);
  const [onlyUnverified, setOnlyUnverified] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncKey, setSyncKey] = useState(0);

  const load = useCallback(async () => {
    const r = await apiFetch<{ facts: Fact[] }>(base);
    setFacts(r.facts);
  }, [base]);
  useEffect(() => {
    load().catch((e) =>
      setError(e instanceof ApiError ? e.message : t('content.shared.loadFailed')),
    );
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    setNotice(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('content.shared.failed'));
    }
  };

  const shown = (facts ?? []).filter((f) => !onlyUnverified || f.status === 'unverified');
  const unverifiedCount = (facts ?? []).filter((f) => f.status === 'unverified').length;

  return (
    <div className="adm-stack">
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
      <FactSyncPanel
        orgId={orgId}
        siteId={siteId}
        facts={facts ?? []}
        reloadKey={syncKey}
        canApprove={canApprove}
        canPublish={canPublish}
      />
      {canEdit && (
        <div className="adm-card">
          <h2 className="adm-h2">{t('content.facts.add.heading')}</h2>
          <AsyncForm
            submitLabel={t('common.add')}
            onSubmit={async (f) => {
              await apiFetch(base, {
                body: {
                  category: f.get('category'),
                  label: f.get('label'),
                  value: f.get('value'),
                  source: f.get('source'),
                  sourceDetail: f.get('sourceDetail') || undefined,
                  key: f.get('key') || undefined,
                },
              });
              (document.getElementById('fact-add-label') as HTMLInputElement | null)?.focus();
              await load();
            }}
          >
            <div className="adm-row">
              <Field label={t('content.facts.add.category')}>
                <select name="category" defaultValue="offering">
                  {(Object.keys(categoryLabels) as Category[]).map((c) => (
                    <option key={c} value={c}>
                      {categoryLabels[c]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('content.facts.add.label')}>
                <input
                  id="fact-add-label"
                  name="label"
                  required
                  placeholder={t('content.facts.add.labelPlaceholder')}
                />
              </Field>
              <Field label={t('content.facts.add.key')}>
                <input
                  name="key"
                  placeholder={t('content.facts.add.keyPlaceholder')}
                  pattern="[a-z][a-z0-9_]*(\.[a-z0-9_]+)*"
                />
              </Field>
            </div>
            <Field label={t('content.facts.add.value')}>
              <textarea name="value" required />
            </Field>
            <div className="adm-row">
              <Field label={t('content.facts.add.source')}>
                <select name="source" defaultValue="user">
                  {Object.entries(SOURCE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {t(v)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('content.facts.add.sourceDetail')}>
                <input
                  name="sourceDetail"
                  placeholder={t('content.facts.add.sourceDetailPlaceholder')}
                />
              </Field>
            </div>
          </AsyncForm>
        </div>
      )}
      <div className="adm-card adm-stack">
        <div className="adm-row" style={{ justifyContent: 'space-between' }}>
          <h2 className="adm-h2" style={{ margin: 0 }}>
            {t('content.facts.list.heading')}
          </h2>
          <label className="adm-row">
            <input
              type="checkbox"
              checked={onlyUnverified}
              onChange={(e) => setOnlyUnverified(e.target.checked)}
            />
            {t('content.facts.list.onlyUnverified', { count: unverifiedCount })}
          </label>
        </div>
        {facts === null ? (
          <p className="adm-muted">{t('common.loading')}</p>
        ) : shown.length === 0 ? (
          <p className="adm-muted">{t('content.facts.list.empty')}</p>
        ) : (
          // 幅の狭い画面では表だけを横にスクロールする（ページ全体をはみ出させない）
          <div className="facts__scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{t('content.facts.list.colItem')}</th>
                  <th>{t('content.facts.list.colValue')}</th>
                  <th>{t('content.facts.list.colSource')}</th>
                  <th>{t('content.facts.list.colStatus')}</th>
                  <th>{t('content.facts.list.colUsedBy')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((f) => (
                  <tr key={f.id} data-fact-key={f.key}>
                    <td>
                      <div className="adm-muted">{categoryLabels[f.category]}</div>
                      <strong>{f.label}</strong>
                      <div className="adm-muted">
                        <code>{f.key}</code>
                        {t('content.facts.list.version', { version: String(f.version) })}
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'pre-wrap', maxWidth: 360 }}>
                      {editing === f.id ? (
                        <AsyncForm
                          submitLabel={t('common.save')}
                          onSubmit={async (form) => {
                            await apiFetch(`${base}/${f.id}`, {
                              method: 'PATCH',
                              body: { value: form.get('value') },
                            });
                            setEditing(null);
                            await load();
                          }}
                        >
                          <textarea
                            className="adm-input"
                            name="value"
                            defaultValue={f.value}
                            aria-label={t('content.facts.list.valueLabel', { label: f.label })}
                          />
                        </AsyncForm>
                      ) : (
                        f.value
                      )}
                    </td>
                    <td>
                      {t(SOURCE_LABELS[f.source])}
                      {f.sourceDetail && <div className="adm-muted">{f.sourceDetail}</div>}
                    </td>
                    <td>
                      <span className={`adm-badge ${STATUS[f.status].cls}`}>
                        {t(STATUS[f.status].label)}
                      </span>
                    </td>
                    <td>
                      {f.usedBy.length === 0 ? (
                        <span className="adm-muted">{t('common.none')}</span>
                      ) : (
                        f.usedBy.map((u) => u.pageTitle).join(t('content.shared.listSeparator'))
                      )}
                    </td>
                    <td>
                      <div className="adm-row">
                        {canEdit && editing !== f.id && (
                          <button
                            className="adm-btn adm-btn--small"
                            onClick={() => setEditing(f.id)}
                          >
                            {t('common.edit')}
                          </button>
                        )}
                        {canVerify && f.status !== 'verified' && (
                          <button
                            className="adm-btn adm-btn--small"
                            onClick={() =>
                              act(async () => {
                                const r = await apiFetch<{ sync: SyncResult | null }>(
                                  `${base}/${f.id}/review`,
                                  { body: { status: 'verified' } },
                                );
                                setSyncKey((k) => k + 1);
                                setNotice(syncNotice(t, f.label, r.sync));
                              })
                            }
                          >
                            {t('content.facts.list.verify')}
                          </button>
                        )}
                        {canVerify && f.status !== 'rejected' && (
                          <button
                            className="adm-btn adm-btn--small"
                            onClick={() =>
                              act(() =>
                                apiFetch(`${base}/${f.id}/review`, {
                                  body: { status: 'rejected' },
                                }),
                              )
                            }
                          >
                            {t('content.facts.list.reject')}
                          </button>
                        )}
                        {canEdit && (
                          <button
                            className="adm-btn adm-btn--small adm-btn--danger"
                            onClick={() =>
                              confirm(t('content.facts.list.confirmDelete', { label: f.label })) &&
                              act(() => apiFetch(`${base}/${f.id}`, { method: 'DELETE' }))
                            }
                          >
                            {t('common.delete')}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
