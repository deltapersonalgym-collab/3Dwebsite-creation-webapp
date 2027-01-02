'use client';

import { useCallback, useEffect, useState } from 'react';
import { useConfirm, type Question } from '@/components/Dialog';
import { Notice } from '@/components/Notice';
import { Row, Rows } from '@/components/Settings';
import { Skeleton } from '@/components/Skeleton';
import { formatDateTime } from '@/i18n/format';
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
  comparedWith: string | null;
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

interface Actions {
  busy: boolean;
  act: (fn: () => Promise<string | null>) => Promise<boolean>;
  ask: (question: Question) => Promise<boolean>;
  reload: () => Promise<void>;
}

function VersionRow({
  ext,
  v,
  busy,
  act,
  ask,
  reload,
}: { ext: ReviewExtension; v: ReviewVersion } & Actions) {
  const [note, setNote] = useState('');
  const s = VERSION_STATUS[v.status];
  const label = `「${ext.name}」の版${v.version}`;

  async function suspend() {
    let installations = 0;
    const done = await ask({
      title: `${label}を停止しますか？`,
      text: `導入している${v.installs}サイトで、ブロックが代わりの表示になり、イベントとAPIが止まります。停止はあとで解除できます。`,
      action: '停止する',
      danger: true,
      run: async () => {
        const r = await apiFetch<{ installations: number }>(
          `/api/v1/ops/extension-versions/${v.id}/suspend`,
          { body: { reason: note } },
        );
        installations = r.installations;
      },
    });
    if (!done) return;
    await act(async () => {
      await reload();
      return `${label}を停止しました（導入先${installations}サイト。導入先と開発者に通知します）`;
    });
  }

  return (
    <div className="ops-version adm-stack" data-testid={`review-${ext.slug}-${v.version}`}>
      <div>
        <div className="adm-titlerow">
          <h3 className="adm-h2">版{v.version}</h3>
          <span className={`adm-badge ${s.cls}`}>{s.label}</span>
        </div>
        <p className="adm-meta">
          <span>{formatDateTime(v.submittedAt, 'ja')}に提出</span>
          <span>{v.installs}サイトに導入</span>
        </p>
      </div>
      {v.unreadable && (
        <div role="alert" className="adm-alert adm-alert--error">
          保存されているmanifestを読めません。承認はできません（停止はできます）。
        </div>
      )}
      {!v.unreadable && (
        <Rows>
          <Row label="互換">
            {v.compatible ? `互換（engine ${v.engine}）` : `非互換（engine ${v.engine}）`}
          </Row>
          <Row label="権限">{v.permissions.join(', ') || 'なし'}</Row>
          {v.addedPermissions.length > 0 && (
            <Row label={v.comparedWith ? `版${v.comparedWith}から増えた権限` : '権限の内容'}>
              <span className="adm-badge adm-badge--warn">
                {v.addedPermissions.map((p) => p.label).join('、')}
              </span>
            </Row>
          )}
          <Row label="イベント">{v.events.join(', ') || 'なし'}</Row>
          <Row label="ブロック">
            {v.blocks.map((b) => `${b.name}（${b.id}）`).join('、') || 'なし'}
          </Row>
          {v.suspendedReason ? (
            <Row label="停止の理由">{v.suspendedReason}</Row>
          ) : (
            v.reviewNote && <Row label="審査のメモ">{v.reviewNote}</Row>
          )}
        </Rows>
      )}
      <details className="adm-fold">
        <summary>manifestを見る</summary>
        <pre className="ops-manifest">{JSON.stringify(v.manifest, null, 2)}</pre>
      </details>
      {v.status === 'submitted' && (
        <form
          method="post"
          className="adm-stack"
          aria-label={`${label}の審査`}
          onSubmit={(e) => e.preventDefault()}
        >
          <label className="adm-field">
            <span>審査のメモ（却下するときは必須。開発者に伝わります）</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          </label>
          <div className="adm-actions">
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
          method="post"
          className="ops-reason"
          aria-label={`${label}の停止`}
          onSubmit={(e) => {
            e.preventDefault();
            void suspend();
          }}
        >
          <label className="adm-field">
            <span>停止する理由（導入先と開発者に伝わります）</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={1} />
          </label>
          <button type="submit" className="adm-btn adm-btn--danger" disabled={busy || !note.trim()}>
            この版を停止
          </button>
        </form>
      )}
      {v.status === 'suspended' && (
        <button
          className="adm-btn"
          disabled={busy}
          onClick={async () => {
            const done = await ask({
              title: `${label}の停止を解除しますか？`,
              text: '導入先で、再び動きます。',
              action: '解除する',
              run: () =>
                apiFetch(`/api/v1/ops/extension-versions/${v.id}/suspend`, { method: 'DELETE' }),
            });
            if (!done) return;
            await act(async () => {
              await reload();
              return `${label}の停止を解除しました`;
            });
          }}
        >
          停止を解除
        </button>
      )}
    </div>
  );
}

function ExtensionSection({ ext, ...actions }: { ext: ReviewExtension } & Actions) {
  const { busy, act, reload } = actions;
  const [reason, setReason] = useState('');
  const pending = ext.versions.filter((v) => v.status === 'submitted').length;
  return (
    <section className="adm-setting ext-ops" aria-label={`拡張：${ext.name}`}>
      <div className="adm-setting__head">
        <h2 className="adm-h2">{ext.name}</h2>
        {pending > 0 && <span className="adm-badge adm-badge--warn">審査待ち{pending}件</span>}
        <p>
          <code>{ext.slug}</code>
        </p>
        <p>{ext.official ? '公式の拡張' : `開発：${ext.developer.orgName ?? '不明'}`}</p>
      </div>
      <div className="adm-setting__body">
        {ext.versions.map((v) => (
          // What was typed for the review is no reason to stop the version later
          <VersionRow key={`${v.id} ${v.status}`} ext={ext} v={v} {...actions} />
        ))}
        <div className="ops-version adm-stack">
          <div className="adm-titlerow">
            <h3 className="adm-h2">カタログ</h3>
            {ext.status === 'listed' ? (
              <span className="adm-badge adm-badge--ok">掲載中</span>
            ) : (
              <span className="adm-badge adm-badge--warn">外しています</span>
            )}
          </div>
          {ext.status === 'listed' ? (
            <div className="ops-reason">
              <label className="adm-field">
                <span>{ext.name}をカタログから外す理由</span>
                <input value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
              <button
                className="adm-btn"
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
            </div>
          ) : (
            <>
              {ext.delistedReason && <p className="adm-muted">理由：{ext.delistedReason}</p>}
              <button
                className="adm-btn"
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
      </div>
    </section>
  );
}

export function OpsExtensionsClient() {
  const [list, setList] = useState<ReviewExtension[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { ask, element } = useConfirm();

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
    <>
      {error && <Notice kind="error">{error}</Notice>}
      {notice && <Notice kind="ok">{notice}</Notice>}
      {!list && !error && <Skeleton label="読み込み中" rows={6} tall />}
      {list?.length === 0 && <p className="adm-empty">拡張はまだありません</p>}
      {list?.map((ext) => (
        <ExtensionSection key={ext.id} ext={ext} busy={busy} act={act} ask={ask} reload={load} />
      ))}
      {element}
    </>
  );
}
