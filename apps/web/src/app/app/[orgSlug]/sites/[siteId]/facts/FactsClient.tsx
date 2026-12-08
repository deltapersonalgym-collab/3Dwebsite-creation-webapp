'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';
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
  user: '入力',
  document: '資料',
  website: 'Webサイト',
  ai_suggested: 'AIの提案',
} as const;
const STATUS = {
  unverified: { label: '未確認', cls: 'adm-badge--warn' },
  verified: { label: '確認済み', cls: 'adm-badge--ok' },
  rejected: { label: '却下', cls: 'adm-badge--danger' },
} as const;

interface SyncResult {
  status: string;
  auto: boolean;
  publicationNumber: number | null;
  error: { message: string } | null;
}

/** 確認した結果、公開ページへの反映がどうなったか */
function syncNotice(label: string, sync: SyncResult | null): string {
  if (!sync) return `「${label}」を確認済みにしました`;
  if (sync.error) return `「${label}」を確認済みにしました。${sync.error.message}`;
  if (sync.status === 'published')
    return `「${label}」を確認済みにし、自動で反映して公開 #${sync.publicationNumber} を依頼しました`;
  if (sync.status === 'applied') return `「${label}」を確認済みにし、自動で下書きに反映しました`;
  return `「${label}」を確認済みにしました。公開ページへの変更案を作りました（承認待ち）`;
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
    load().catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'));
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    setNotice(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '失敗しました');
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
          <h2 className="adm-h2">項目を追加</h2>
          <AsyncForm
            submitLabel="追加"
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
              <Field label="分類">
                <select name="category" defaultValue="offering">
                  {(Object.keys(categoryLabels) as Category[]).map((c) => (
                    <option key={c} value={c}>
                      {categoryLabels[c]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="項目名">
                <input id="fact-add-label" name="label" required placeholder="例：R1 消費電力" />
              </Field>
              <Field label="キー（任意）">
                <input
                  name="key"
                  placeholder="例：product.r1.power"
                  pattern="[a-z][a-z0-9_]*(\.[a-z0-9_]+)*"
                />
              </Field>
            </div>
            <Field label="内容">
              <textarea name="value" required />
            </Field>
            <div className="adm-row">
              <Field label="出典の種類">
                <select name="source" defaultValue="user">
                  {Object.entries(SOURCE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="出典の詳細">
                <input name="sourceDetail" placeholder="例：製品仕様書 2026年版 p.3" />
              </Field>
            </div>
          </AsyncForm>
        </div>
      )}
      <div className="adm-card adm-stack">
        <div className="adm-row" style={{ justifyContent: 'space-between' }}>
          <h2 className="adm-h2" style={{ margin: 0 }}>
            登録済みの事業情報
          </h2>
          <label className="adm-row">
            <input
              type="checkbox"
              checked={onlyUnverified}
              onChange={(e) => setOnlyUnverified(e.target.checked)}
            />
            未確認だけを表示（{unverifiedCount}件）
          </label>
        </div>
        {facts === null ? (
          <p className="adm-muted">読み込み中…</p>
        ) : shown.length === 0 ? (
          <p className="adm-muted">該当する項目はありません。</p>
        ) : (
          // 幅の狭い画面では表だけを横にスクロールする（ページ全体をはみ出させない）
          <div className="facts__scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>分類・項目</th>
                  <th>内容</th>
                  <th>出典</th>
                  <th>状態</th>
                  <th>参照ページ</th>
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
                        <code>{f.key}</code>・v{f.version}
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'pre-wrap', maxWidth: 360 }}>
                      {editing === f.id ? (
                        <AsyncForm
                          submitLabel="保存"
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
                            aria-label={`${f.label}の内容`}
                          />
                        </AsyncForm>
                      ) : (
                        f.value
                      )}
                    </td>
                    <td>
                      {SOURCE_LABELS[f.source]}
                      {f.sourceDetail && <div className="adm-muted">{f.sourceDetail}</div>}
                    </td>
                    <td>
                      <span className={`adm-badge ${STATUS[f.status].cls}`}>
                        {STATUS[f.status].label}
                      </span>
                    </td>
                    <td>
                      {f.usedBy.length === 0 ? (
                        <span className="adm-muted">なし</span>
                      ) : (
                        f.usedBy.map((u) => u.pageTitle).join('、')
                      )}
                    </td>
                    <td>
                      <div className="adm-row">
                        {canEdit && editing !== f.id && (
                          <button
                            className="adm-btn adm-btn--small"
                            onClick={() => setEditing(f.id)}
                          >
                            編集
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
                                setNotice(syncNotice(f.label, r.sync));
                              })
                            }
                          >
                            確認済みにする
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
                            却下
                          </button>
                        )}
                        {canEdit && (
                          <button
                            className="adm-btn adm-btn--small adm-btn--danger"
                            onClick={() =>
                              confirm(`「${f.label}」を削除しますか？`) &&
                              act(() => apiFetch(`${base}/${f.id}`, { method: 'DELETE' }))
                            }
                          >
                            削除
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
