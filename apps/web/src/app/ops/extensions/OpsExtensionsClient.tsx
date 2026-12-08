'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';

type VersionStatus = 'submitted' | 'approved' | 'rejected' | 'suspended';
interface ReviewVersion {
  id: string;
  version: string;
  status: VersionStatus;
  reviewNote: string | null;
  suspendedReason: string | null;
  submittedAt: string;
  reviewedAt: string | null;
  engine: string;
  compatible: boolean;
  permissions: string[];
  events: string[];
  blocks: { id: string; name: string }[];
  manifest: Record<string, unknown>;
  addedPermissions: { key: string; label: string }[];
  installs: number;
  unreadable: boolean;
}
interface ReviewExtension {
  id: string;
  slug: string;
  name: string;
  official: boolean;
  status: 'listed' | 'delisted';
  delistedReason: string | null;
  developer: { orgId: string | null; orgName: string | null };
  versions: ReviewVersion[];
}

const VERSION_STATUS: Record<VersionStatus, { label: string; cls: string }> = {
  submitted: { label: '審査待ち', cls: 'adm-badge--warn' },
  approved: { label: '承認済み', cls: 'adm-badge--ok' },
  rejected: { label: '却下', cls: 'adm-badge--danger' },
  suspended: { label: '停止中', cls: 'adm-badge--danger' },
};

const fmt = (s: string) =>
  new Date(s).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' });

function VersionRow({
  ext,
  v,
  busy,
  act,
  reload,
}: {
  ext: ReviewExtension;
  v: ReviewVersion;
  busy: boolean;
  act: (fn: () => Promise<string | null>) => Promise<boolean>;
  reload: () => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const s = VERSION_STATUS[v.status];
  const label = `${ext.name} 版 ${v.version}`;
  return (
    <div className="adm-card adm-stack" data-testid={`review-${ext.slug}-${v.version}`}>
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <strong>
          版 {v.version} <span className={`adm-badge ${s.cls}`}>{s.label}</span>
        </strong>
        <span className="adm-muted">
          提出 {fmt(v.submittedAt)}・導入 {v.installs} サイト
        </span>
      </div>
      {v.unreadable && (
        <div role="alert" className="adm-alert adm-alert--error">
          保存されている manifest を読めません。承認はできません（停止はできます）。
        </div>
      )}
      {!v.unreadable && (
        <dl className="forms-admin__fields">
          <dt>互換</dt>
          <dd>{v.compatible ? `互換（engine ${v.engine}）` : `非互換（engine ${v.engine}）`}</dd>
          <dt>権限</dt>
          <dd>{v.permissions.join(', ') || 'なし'}</dd>
          {v.addedPermissions.length > 0 && (
            <>
              <dt>前の承認済みの版から増えた権限</dt>
              <dd>
                <span className="adm-badge adm-badge--warn">
                  {v.addedPermissions.map((p) => p.label).join('・')}
                </span>
              </dd>
            </>
          )}
          <dt>イベント</dt>
          <dd>{v.events.join(', ') || 'なし'}</dd>
          <dt>ブロック</dt>
          <dd>{v.blocks.map((b) => `${b.name}（${b.id}）`).join('・') || 'なし'}</dd>
        </dl>
      )}
      {(v.reviewNote || v.suspendedReason) && (
        <p className="adm-muted" style={{ margin: 0 }}>
          {v.suspendedReason ? `停止の理由：${v.suspendedReason}` : `審査のメモ：${v.reviewNote}`}
        </p>
      )}
      <details>
        <summary>manifest</summary>
        <pre style={{ fontSize: 12 }}>{JSON.stringify(v.manifest, null, 2)}</pre>
      </details>
      {v.status === 'submitted' && (
        <form
          className="adm-stack"
          aria-label={`${label}の審査`}
          onSubmit={(e) => e.preventDefault()}
        >
          <label className="adm-field">
            <span>審査のメモ（却下するときは必須。開発者に伝わります）</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          </label>
          <div className="adm-row">
            <button
              type="button"
              className="adm-btn adm-btn--primary"
              disabled={busy || v.unreadable || !v.compatible}
              onClick={() =>
                act(async () => {
                  await apiFetch(`/api/v1/ops/extension-versions/${v.id}/review`, {
                    body: { decision: 'approve', note: note || undefined },
                  });
                  await reload();
                  return `${label}を承認しました`;
                })
              }
            >
              承認
            </button>
            <button
              type="button"
              className="adm-btn adm-btn--danger"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await apiFetch(`/api/v1/ops/extension-versions/${v.id}/review`, {
                    body: { decision: 'reject', note: note || undefined },
                  });
                  await reload();
                  return `${label}を却下しました`;
                })
              }
            >
              却下
            </button>
          </div>
        </form>
      )}
      {v.status === 'approved' && (
        <form
          className="adm-stack"
          aria-label={`${label}の停止`}
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              if (
                !confirm(
                  `${label}を停止しますか？ 導入している ${v.installs} サイトでブロックが代わりの表示になり、イベント・API が止まります`,
                )
              )
                return null;
              const r = await apiFetch<{ installations: number }>(
                `/api/v1/ops/extension-versions/${v.id}/suspend`,
                { body: { reason: note } },
              );
              await reload();
              return `${label}を停止しました（導入先 ${r.installations} サイト。導入先と開発者に通知します）`;
            });
          }}
        >
          <label className="adm-field">
            <span>停止する理由（導入先と開発者に伝わります）</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          </label>
          <div>
            <button
              type="submit"
              className="adm-btn adm-btn--danger"
              disabled={busy || !note.trim()}
            >
              この版を停止
            </button>
          </div>
        </form>
      )}
      {v.status === 'suspended' && (
        <div>
          <button
            className="adm-btn"
            disabled={busy}
            onClick={() =>
              act(async () => {
                if (!confirm(`${label}の停止を解除しますか？ 導入先で再び動きます`)) return null;
                await apiFetch(`/api/v1/ops/extension-versions/${v.id}/suspend`, {
                  method: 'DELETE',
                });
                await reload();
                return `${label}の停止を解除しました`;
              })
            }
          >
            停止を解除
          </button>
        </div>
      )}
    </div>
  );
}

function ExtensionSection({
  ext,
  busy,
  act,
  reload,
}: {
  ext: ReviewExtension;
  busy: boolean;
  act: (fn: () => Promise<string | null>) => Promise<boolean>;
  reload: () => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const pending = ext.versions.filter((v) => v.status === 'submitted').length;
  return (
    <section className="adm-card adm-stack ext-ops" aria-label={`拡張：${ext.name}`}>
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h2 className="adm-h2" style={{ margin: 0 }}>
          {ext.name} <code className="adm-muted">{ext.slug}</code>{' '}
          {ext.official && <span className="adm-badge">公式</span>}{' '}
          {pending > 0 && <span className="adm-badge adm-badge--warn">審査待ち {pending}</span>}
        </h2>
        <span className="adm-muted">
          開発：{ext.official ? '運営' : (ext.developer.orgName ?? '不明')}
        </span>
      </div>
      <div className="adm-row">
        {ext.status === 'listed' ? (
          <>
            <span className="adm-badge adm-badge--ok">カタログに掲載中</span>
            <input
              className="adm-input"
              style={{ width: 'auto', flex: 1, minWidth: 200 }}
              placeholder="カタログから外す理由"
              aria-label={`${ext.name}をカタログから外す理由`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <button
              className="adm-btn adm-btn--small"
              disabled={busy || !reason.trim()}
              onClick={() =>
                act(async () => {
                  await apiFetch(`/api/v1/ops/extensions/${ext.id}/listing`, {
                    method: 'PUT',
                    body: { listed: false, reason },
                  });
                  setReason('');
                  await reload();
                  return `${ext.name}をカタログから外しました（導入済みのサイトでは動き続けます）`;
                })
              }
            >
              カタログから外す
            </button>
          </>
        ) : (
          <>
            <span className="adm-badge adm-badge--warn">カタログから外しています</span>
            {ext.delistedReason && <span className="adm-muted">理由：{ext.delistedReason}</span>}
            <button
              className="adm-btn adm-btn--small"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await apiFetch(`/api/v1/ops/extensions/${ext.id}/listing`, {
                    method: 'PUT',
                    body: { listed: true },
                  });
                  await reload();
                  return `${ext.name}をカタログに戻しました`;
                })
              }
            >
              カタログに戻す
            </button>
          </>
        )}
      </div>
      {ext.versions.map((v) => (
        <VersionRow key={v.id} ext={ext} v={v} busy={busy} act={act} reload={reload} />
      ))}
    </section>
  );
}

export function OpsExtensionsClient() {
  const [list, setList] = useState<ReviewExtension[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await apiFetch<{ extensions: ReviewExtension[] }>('/api/v1/ops/extensions');
    setList(r.extensions);
  }, []);
  useEffect(() => {
    load().catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'));
  }, [load]);

  const act = useCallback(async (fn: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '失敗しました');
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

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
      {list === null ? (
        <p className="adm-muted">読み込み中…</p>
      ) : list.length === 0 ? (
        <p className="adm-muted">拡張はまだありません。</p>
      ) : (
        list.map((ext) => (
          <ExtensionSection key={ext.id} ext={ext} busy={busy} act={act} reload={load} />
        ))
      )}
    </div>
  );
}
