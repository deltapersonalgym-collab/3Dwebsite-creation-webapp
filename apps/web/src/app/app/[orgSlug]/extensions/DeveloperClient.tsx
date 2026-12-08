'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';

type VersionStatus = 'submitted' | 'approved' | 'rejected' | 'suspended';
interface Version {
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
}
interface DevExtension {
  id: string;
  slug: string;
  name: string;
  status: 'listed' | 'delisted';
  delistedReason: string | null;
  createdAt: string;
  installs: number;
  versions: Version[];
  deliveries: {
    sent: number;
    failed: number;
    waiting: number;
    skipped: number;
    recentErrors: { eventType: string; code: string; message: string; at: string }[];
  };
}
interface Issue {
  path: string;
  message: string;
}

export const VERSION_STATUS: Record<VersionStatus, { label: string; cls: string }> = {
  submitted: { label: '審査待ち', cls: 'adm-badge--warn' },
  approved: { label: '承認済み', cls: 'adm-badge--ok' },
  rejected: { label: '却下', cls: 'adm-badge--danger' },
  suspended: { label: '停止中', cls: 'adm-badge--danger' },
};

const fmt = (s: string) =>
  new Date(s).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' });

const SAMPLE = `{
  "manifestVersion": 1,
  "id": "example.business-calendar",
  "name": "営業カレンダー",
  "version": "1.0.0",
  "description": "営業日と休業日を表示します",
  "publisher": { "name": "Example", "url": "https://example.com" },
  "engine": "^1.0.0",
  "permissions": ["site.read", "pages.embed"],
  "webhook": { "url": "https://example.com/hooks", "events": ["site.published"] },
  "blocks": [
    { "id": "calendar", "name": "営業カレンダー", "url": "https://example.com/blocks/calendar" }
  ]
}`;

/** manifest の問題（場所と理由）を一覧にする */
function manifestIssues(e: unknown): Issue[] {
  if (e instanceof ApiError && (e.code === 'manifest_invalid' || e.code === 'incompatible_engine'))
    return (e.details as { issues?: Issue[] } | null)?.issues ?? [];
  return [];
}

function IssueList({ issues }: { issues: Issue[] }) {
  if (issues.length === 0) return null;
  return (
    <ul className="ext-dev__issues" role="alert" aria-label="manifest の問題">
      {issues.map((i, n) => (
        <li key={n}>
          <code>{i.path}</code>：{i.message}
        </li>
      ))}
    </ul>
  );
}

function SecretNotice({
  secret,
  slug,
  apiBase,
  onClose,
}: {
  secret: string;
  slug: string;
  apiBase: string;
  onClose: () => void;
}) {
  return (
    <div className="adm-alert adm-alert--warn" data-testid="extension-secret">
      <strong>拡張の秘密鍵（この画面でだけ表示します）</strong>
      <p>
        拡張のサーバーの秘密管理機能に保管してください。イベントの署名の検証と、API
        のアクセスの鍵の発行（{apiBase}/token、Basic 認証のユーザー名は <code>{slug}</code>
        ）に使います。なくした場合は作り直せます。
      </p>
      <code className="ext-dev__secret">{secret}</code>
      <div>
        <button className="adm-btn adm-btn--small" onClick={onClose}>
          保管したので閉じる
        </button>
      </div>
    </div>
  );
}

function ExtensionCard({
  ext,
  busy,
  act,
  base,
  reload,
  onSecret,
}: {
  ext: DevExtension;
  busy: boolean;
  act: (fn: () => Promise<string | null>) => Promise<boolean>;
  base: string;
  reload: () => Promise<void>;
  onSecret: (secret: string, slug: string) => void;
}) {
  const [manifest, setManifest] = useState('');
  const [issues, setIssues] = useState<Issue[]>([]);
  const [open, setOpen] = useState(false);
  return (
    <article
      className="adm-card adm-stack"
      aria-label={`開発した拡張：${ext.name}`}
      data-testid={`dev-${ext.slug}`}
    >
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h2 className="adm-h2" style={{ margin: 0 }}>
          {ext.name} <code className="adm-muted">{ext.slug}</code>
        </h2>
        <span>
          {ext.status === 'listed' ? (
            <span className="adm-badge">カタログに掲載</span>
          ) : (
            <span className="adm-badge adm-badge--warn">カタログから外されています</span>
          )}{' '}
          <span className="adm-muted">導入 {ext.installs} サイト</span>
        </span>
      </div>
      {ext.status === 'delisted' && ext.delistedReason && (
        <p className="adm-muted">理由：{ext.delistedReason}</p>
      )}
      <table className="adm-table ext-table" aria-label={`${ext.name}の版`}>
        <thead>
          <tr>
            <th>版</th>
            <th>状態</th>
            <th>提出</th>
            <th>権限</th>
            <th>運営者から</th>
          </tr>
        </thead>
        <tbody>
          {ext.versions.map((v) => {
            const s = VERSION_STATUS[v.status];
            return (
              <tr key={v.id} data-testid={`dev-version-${v.version}`}>
                <td data-label="版">
                  {v.version}
                  {!v.compatible && (
                    <>
                      <br />
                      <small className="adm-muted">非互換（engine {v.engine}）</small>
                    </>
                  )}
                </td>
                <td data-label="状態">
                  <span className={`adm-badge ${s.cls}`}>{s.label}</span>
                </td>
                <td data-label="提出">{fmt(v.submittedAt)}</td>
                <td data-label="権限">
                  <small>{v.permissions.join(', ') || 'なし'}</small>
                </td>
                <td data-label="運営者から">
                  {v.suspendedReason || v.reviewNote ? (
                    <small>{v.suspendedReason ?? v.reviewNote}</small>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="adm-muted" style={{ margin: 0 }} data-testid="dev-deliveries">
        直近7日のイベント配送：送信済み {ext.deliveries.sent}・失敗 {ext.deliveries.failed}
        ・送信待ち {ext.deliveries.waiting}・送らず {ext.deliveries.skipped}
      </p>
      {ext.deliveries.recentErrors.length > 0 && (
        <details>
          <summary>直近の失敗（{ext.deliveries.recentErrors.length}）</summary>
          <ul className="ext-dev__issues">
            {ext.deliveries.recentErrors.map((e, i) => (
              <li key={i}>
                {fmt(e.at)} {e.eventType}：{e.message}（{e.code}）
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="adm-row">
        <button className="adm-btn adm-btn--small" disabled={busy} onClick={() => setOpen(!open)}>
          {open ? '新しい版の提出をやめる' : '新しい版を提出'}
        </button>
        <button
          className="adm-btn adm-btn--small"
          disabled={busy}
          onClick={() =>
            act(async () => {
              if (
                !confirm(
                  '秘密鍵を作り直しますか？ 今の鍵はすぐに使えなくなるため、拡張のサーバーの設定も変える必要があります',
                )
              )
                return null;
              const r = await apiFetch<{ secret: string }>(`${base}/${ext.id}/secret`, {
                method: 'POST',
              });
              onSecret(r.secret, ext.slug);
              return '秘密鍵を作り直しました';
            })
          }
        >
          秘密鍵を作り直す
        </button>
      </div>
      {open && (
        <form
          className="adm-stack"
          aria-label={`${ext.name}の新しい版を提出`}
          onSubmit={(e) => {
            e.preventDefault();
            setIssues([]);
            void act(async () => {
              try {
                const r = await apiFetch<{ version: Version }>(`${base}/${ext.id}/versions`, {
                  body: { manifest },
                });
                setManifest('');
                setOpen(false);
                await reload();
                return `版 ${r.version.version} を審査に出しました`;
              } catch (err) {
                setIssues(manifestIssues(err));
                throw err;
              }
            });
          }}
        >
          <label className="adm-field">
            <span>manifest（JSON。id は {ext.slug}、version は今より新しい番号）</span>
            <textarea
              name="manifest"
              value={manifest}
              onChange={(e) => setManifest(e.target.value)}
              spellCheck={false}
            />
          </label>
          <IssueList issues={issues} />
          <div>
            <button className="adm-btn adm-btn--primary" type="submit" disabled={busy || !manifest}>
              審査に出す
            </button>
          </div>
        </form>
      )}
    </article>
  );
}

export function DeveloperClient({ orgId, apiBase }: { orgId: string; apiBase: string }) {
  const base = `/api/v1/orgs/${orgId}/extensions`;
  const [list, setList] = useState<DevExtension[] | null>(null);
  const [manifest, setManifest] = useState('');
  const [issues, setIssues] = useState<Issue[]>([]);
  const [secret, setSecret] = useState<{ secret: string; slug: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await apiFetch<{ extensions: DevExtension[] }>(base);
    setList(r.extensions);
  }, [base]);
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
    <div className="adm-stack ext-dev">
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
      {secret && (
        <SecretNotice
          secret={secret.secret}
          slug={secret.slug}
          apiBase={apiBase}
          onClose={() => setSecret(null)}
        />
      )}

      <section className="adm-card adm-stack" aria-label="拡張の登録">
        <h2 className="adm-h2" style={{ margin: 0 }}>
          拡張を登録して審査に出す
        </h2>
        <p className="adm-muted" style={{ margin: 0 }}>
          manifest は SDK の <code>mirai-ext validate manifest.json</code>{' '}
          で事前に確かめられます。拡張の API の受け口：<code>{apiBase}</code>
        </p>
        <form
          className="adm-stack"
          aria-label="拡張の登録"
          onSubmit={(e) => {
            e.preventDefault();
            setIssues([]);
            void act(async () => {
              try {
                const r = await apiFetch<{
                  extension: { id: string; slug: string; name: string };
                  version: Version;
                  secret: string;
                }>(base, { body: { manifest } });
                setSecret({ secret: r.secret, slug: r.extension.slug });
                setManifest('');
                await load();
                return `${r.extension.name}（版 ${r.version.version}）を登録し、審査に出しました`;
              } catch (err) {
                setIssues(manifestIssues(err));
                throw err;
              }
            });
          }}
        >
          <label className="adm-field">
            <span>manifest（JSON）</span>
            <textarea
              name="manifest"
              value={manifest}
              placeholder={SAMPLE}
              onChange={(e) => setManifest(e.target.value)}
              spellCheck={false}
            />
          </label>
          <IssueList issues={issues} />
          <div>
            <button className="adm-btn adm-btn--primary" type="submit" disabled={busy || !manifest}>
              登録して審査に出す
            </button>
          </div>
        </form>
      </section>

      {list === null ? (
        <p className="adm-muted">読み込み中…</p>
      ) : list.length === 0 ? (
        <p className="adm-muted">まだ登録した拡張はありません。</p>
      ) : (
        list.map((ext) => (
          <ExtensionCard
            key={ext.id}
            ext={ext}
            busy={busy}
            act={act}
            base={base}
            reload={load}
            onSecret={(s, slug) => setSecret({ secret: s, slug })}
          />
        ))
      )}
    </div>
  );
}
