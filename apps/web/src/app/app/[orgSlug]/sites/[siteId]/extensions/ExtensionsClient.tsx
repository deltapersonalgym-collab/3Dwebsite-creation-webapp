'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import {
  ExtensionSettingsFields,
  initialSettingValues,
  settingsForSubmit,
  type ExtensionSettingField,
  type ExtensionSettingValues,
} from '@/components/ExtensionSettingsFields';

interface Permission {
  key: string;
  label: string;
  description: string;
}
interface Publisher {
  name: string;
  url?: string;
}
interface CatalogEntry {
  extensionId: string;
  slug: string;
  name: string;
  description: string;
  publisher: Publisher;
  official: boolean;
  privacyPolicyUrl: string | null;
  supportUrl: string | null;
  latest: { id: string; version: string; blocks: { id: string; name: string }[] };
  permissions: Permission[];
  settings: ExtensionSettingField[];
  installationId: string | null;
}
interface Delivery {
  id: string;
  eventType: string;
  status: string;
  attempts: number;
  lastError: { code: string; message: string; httpStatus?: number } | null;
  createdAt: string;
  sentAt: string | null;
  canRetry: boolean;
}
interface Installation {
  id: string;
  extension: {
    id: string;
    slug: string;
    name: string;
    official: boolean;
    publisher: Publisher;
    delisted: boolean;
  };
  status: 'active' | 'disabled';
  effective: 'active' | 'disabled' | 'suspended';
  version: {
    id: string;
    version: string;
    suspendedReason: string | null;
    blocks: { id: string; name: string }[];
    events: string[];
  };
  previousVersionId: string | null;
  permissions: Permission[];
  settings: Record<string, unknown>;
  settingFields: ExtensionSettingField[];
  update: { versionId: string; version: string; permissions: Permission[]; added: string[] } | null;
  versions: { id: string; version: string; current: boolean; permissions: string[] }[];
  deliveries: Delivery[];
  installedAt: string;
  updatedAt: string;
}

const EVENT_LABEL: Record<string, string> = {
  'site.published': '公開',
  'form.submitted': 'フォームの受信',
  'installation.created': '導入',
  'installation.updated': '設定・版の変更',
  'installation.enabled': '有効化',
  'installation.disabled': '無効化',
  'installation.deleted': '削除',
};
const DELIVERY_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: '送信待ち', cls: '' },
  sent: { label: '送信済み', cls: 'adm-badge--ok' },
  retrying: { label: '再試行待ち', cls: 'adm-badge--warn' },
  failed: { label: '失敗', cls: 'adm-badge--danger' },
  skipped: { label: '送らず', cls: '' },
};
const EFFECTIVE: Record<Installation['effective'], { label: string; cls: string }> = {
  active: { label: '有効', cls: 'adm-badge--ok' },
  disabled: { label: '無効', cls: 'adm-badge--warn' },
  suspended: { label: '運営者が停止', cls: 'adm-badge--danger' },
};

const fmt = (s: string) =>
  new Date(s).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' });

function PermissionList({
  permissions,
  added = [],
}: {
  permissions: Permission[];
  added?: string[];
}) {
  if (permissions.length === 0) return <p className="adm-muted">求める権限はありません。</p>;
  return (
    <ul className="ext-admin__perms">
      {permissions.map((p) => (
        <li key={p.key}>
          <strong>{p.label}</strong>
          {added.includes(p.key) && <span className="adm-badge adm-badge--warn">新しく求める</span>}
          <br />
          <small className="adm-muted">{p.description}</small>
        </li>
      ))}
    </ul>
  );
}

/** 権限への同意つきで操作する枠（導入・版の変更で共通） */
function ConsentPanel({
  title,
  permissions,
  added,
  note,
  fields,
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
  idPrefix,
}: {
  title: string;
  permissions: Permission[];
  added?: string[];
  note?: string;
  fields: ExtensionSettingField[];
  initial: ExtensionSettingValues;
  submitLabel: string;
  busy: boolean;
  onSubmit: (settings: ExtensionSettingValues) => Promise<Record<string, string> | null>;
  onCancel: () => void;
  idPrefix: string;
}) {
  const [values, setValues] = useState(initial);
  const [agreed, setAgreed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <form
      role="dialog"
      aria-modal="false"
      aria-label={title}
      className="adm-card adm-stack ext-admin__consent"
      onSubmit={async (e) => {
        e.preventDefault();
        const errs = await onSubmit(settingsForSubmit(fields, values));
        setErrors(errs ?? {});
      }}
    >
      <h3 className="adm-h2" style={{ margin: 0 }}>
        {title}
      </h3>
      {note && <p className="adm-muted">{note}</p>}
      <div>
        <p style={{ margin: '0 0 4px' }}>この拡張に次の権限を与えます：</p>
        <PermissionList permissions={permissions} added={added} />
      </div>
      {fields.length > 0 && (
        <fieldset className="adm-stack" style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="adm-h2" style={{ fontSize: 15 }}>
            設定
          </legend>
          <ExtensionSettingsFields
            fields={fields}
            values={values}
            onChange={setValues}
            errors={errors}
            disabled={busy}
            idPrefix={idPrefix}
          />
        </fieldset>
      )}
      <label className="adm-row">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        上の権限を確認し、この拡張に与えることに同意します
      </label>
      <div className="adm-row">
        <button className="adm-btn adm-btn--primary" type="submit" disabled={busy || !agreed}>
          {submitLabel}
        </button>
        <button className="adm-btn" type="button" onClick={onCancel} disabled={busy}>
          やめる
        </button>
      </div>
    </form>
  );
}

function InstallationCard({
  inst,
  canManage,
  busy,
  act,
  base,
  reload,
}: {
  inst: Installation;
  canManage: boolean;
  busy: boolean;
  act: (fn: () => Promise<string | null>) => Promise<boolean>;
  base: string;
  reload: () => Promise<void>;
}) {
  const [values, setValues] = useState(() =>
    initialSettingValues(inst.settingFields, inst.settings),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [changing, setChanging] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  useEffect(() => {
    setValues(initialSettingValues(inst.settingFields, inst.settings));
  }, [inst.settingFields, inst.settings]);

  const url = `${base}/extensions/${inst.id}`;
  const target = changing ? inst.versions.find((v) => v.id === changing) : null;
  const targetPermissions = (keys: string[]): Permission[] =>
    keys.map(
      (k) =>
        inst.update?.permissions.find((p) => p.key === k) ??
        inst.permissions.find((p) => p.key === k) ?? { key: k, label: k, description: '' },
    );
  const older = inst.versions.filter((v) => !v.current && v.id !== inst.update?.versionId);
  const status = EFFECTIVE[inst.effective];

  return (
    <article
      className="adm-card adm-stack ext-admin__inst"
      aria-label={`導入済み：${inst.extension.name}`}
      data-testid={`installation-${inst.extension.slug}`}
    >
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h3 className="adm-h2" style={{ margin: 0 }}>
          {inst.extension.name} {inst.extension.official && <span className="adm-badge">公式</span>}{' '}
          <span className={`adm-badge ${status.cls}`} data-testid="installation-status">
            {status.label}
          </span>
        </h3>
        <span className="adm-muted">
          版 <span data-testid="installation-version">{inst.version.version}</span>・提供：
          {inst.extension.publisher.name}
        </span>
      </div>
      {inst.effective === 'suspended' && (
        <div role="alert" className="adm-alert adm-alert--error">
          この版は運営者により停止されています
          {inst.version.suspendedReason ? `（理由：${inst.version.suspendedReason}）` : ''}
          。公開ページのブロックは代わりの表示になり、イベント・API は止まっています。
          {older.length > 0 || inst.update ? '動作する版に切り替えてください。' : ''}
        </div>
      )}
      {inst.extension.delisted && (
        <p className="adm-muted">
          この拡張はカタログから外されています。導入済みのサイトでは引き続き使えます。
        </p>
      )}
      {inst.version.blocks.length > 0 && (
        <p className="adm-muted" style={{ margin: 0 }}>
          ブロック：{inst.version.blocks.map((b) => b.name).join('・')}
          （制作スタジオの「拡張のブロックを追加」からページに置けます）
        </p>
      )}
      <details>
        <summary>与えている権限（{inst.permissions.length}）</summary>
        <PermissionList permissions={inst.permissions} />
      </details>

      {inst.update && canManage && !changing && (
        <div
          className="adm-alert adm-alert--warn adm-row"
          style={{ justifyContent: 'space-between' }}
        >
          <span>
            新しい版 {inst.update.version} があります
            {inst.update.added.length > 0 && '（新しい権限を求めます）'}
          </span>
          <button
            className="adm-btn adm-btn--small"
            disabled={busy}
            onClick={() => setChanging(inst.update!.versionId)}
          >
            版 {inst.update.version} を確認して更新
          </button>
        </div>
      )}

      {target && (
        <ConsentPanel
          title={`版 ${target.version} に切り替える`}
          permissions={targetPermissions(target.permissions)}
          added={target.permissions.filter((p) => !inst.permissions.some((x) => x.key === p))}
          note={`今の版 ${inst.version.version} から ${target.version} に切り替えます。設定は引き継ぎます。`}
          fields={[]}
          initial={{}}
          submitLabel={`版 ${target.version} に切り替える`}
          busy={busy}
          idPrefix={`ver-${inst.id}`}
          onCancel={() => setChanging(null)}
          onSubmit={async () => {
            await act(async () => {
              const r = await apiFetch<{
                installation: { version: string; direction: 'update' | 'rollback' };
              }>(`${url}/version`, {
                method: 'PUT',
                body: { versionId: target.id, acceptedPermissions: target.permissions },
              });
              setChanging(null);
              setPick('');
              await reload();
              return r.installation.direction === 'update'
                ? `版 ${r.installation.version} に更新しました`
                : `版 ${r.installation.version} に戻しました`;
            });
            return null;
          }}
        />
      )}

      {inst.settingFields.length > 0 && (
        <form
          className="adm-stack"
          aria-label={`${inst.extension.name}の設定`}
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              try {
                await apiFetch(`${url}/settings`, {
                  method: 'PUT',
                  body: { settings: settingsForSubmit(inst.settingFields, values) },
                });
              } catch (err) {
                if (err instanceof ApiError && err.code === 'settings_invalid')
                  setErrors((err.details as { fields?: Record<string, string> })?.fields ?? {});
                throw err;
              }
              setErrors({});
              await reload();
              return `${inst.extension.name}の設定を保存しました`;
            });
          }}
        >
          <h4 className="adm-h2" style={{ fontSize: 15, margin: 0 }}>
            設定
          </h4>
          <ExtensionSettingsFields
            fields={inst.settingFields}
            values={values}
            onChange={setValues}
            errors={errors}
            disabled={!canManage || busy}
            idPrefix={`set-${inst.id}`}
          />
          {canManage && (
            <div>
              <button className="adm-btn adm-btn--primary" type="submit" disabled={busy}>
                設定を保存
              </button>
            </div>
          )}
        </form>
      )}

      {canManage && (
        <div className="adm-row">
          {inst.status === 'active' ? (
            <button
              className="adm-btn"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await apiFetch(`${url}/status`, { method: 'PUT', body: { status: 'disabled' } });
                  await reload();
                  return `${inst.extension.name}を無効にしました。公開ページのブロックは代わりの表示になります`;
                })
              }
            >
              無効にする
            </button>
          ) : (
            <button
              className="adm-btn"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await apiFetch(`${url}/status`, { method: 'PUT', body: { status: 'active' } });
                  await reload();
                  return `${inst.extension.name}を有効にしました`;
                })
              }
            >
              有効にする
            </button>
          )}
          {older.length > 0 && !changing && (
            <>
              <label className="adm-row" style={{ gap: 4 }}>
                <span className="adm-muted">別の版</span>
                <select
                  className="adm-input"
                  style={{ width: 'auto', minHeight: 32 }}
                  value={pick}
                  aria-label={`${inst.extension.name}の切り替え先の版`}
                  onChange={(e) => setPick(e.target.value)}
                >
                  <option value="">選択してください</option>
                  {older.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.version}
                      {v.id === inst.previousVersionId ? '（前に使っていた版）' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="adm-btn"
                disabled={busy || !pick}
                onClick={() => setChanging(pick)}
              >
                この版に戻す
              </button>
            </>
          )}
          <button
            className="adm-btn adm-btn--danger"
            disabled={busy}
            onClick={() =>
              act(async () => {
                if (
                  !confirm(
                    `${inst.extension.name}を削除しますか？ 設定と保存した秘密の値を消し、拡張のアクセスを止めます。ページに置いたブロックは代わりの表示になります`,
                  )
                )
                  return null;
                await apiFetch(url, { method: 'DELETE' });
                await reload();
                return `${inst.extension.name}を削除しました`;
              })
            }
          >
            削除
          </button>
        </div>
      )}

      <details open={inst.deliveries.some((d) => d.status === 'failed')}>
        <summary>イベントの配送（直近10件）</summary>
        {inst.deliveries.length === 0 ? (
          <p className="adm-muted">まだ配送はありません。</p>
        ) : (
          <table className="adm-table ext-table" aria-label={`${inst.extension.name}への配送`}>
            <thead>
              <tr>
                <th>日時</th>
                <th>イベント</th>
                <th>状態</th>
                <th>回数</th>
                <th>内容</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {inst.deliveries.map((d) => {
                const s = DELIVERY_STATUS[d.status] ?? { label: d.status, cls: '' };
                return (
                  <tr key={d.id}>
                    <td data-label="日時">{fmt(d.createdAt)}</td>
                    <td data-label="イベント">{EVENT_LABEL[d.eventType] ?? d.eventType}</td>
                    <td data-label="状態">
                      <span className={`adm-badge ${s.cls}`}>{s.label}</span>
                    </td>
                    <td data-label="回数">{d.attempts}</td>
                    <td data-label="内容">
                      {d.lastError?.message ? <small>{d.lastError.message}</small> : null}
                    </td>
                    <td>
                      {d.canRetry && canManage && (
                        <button
                          className="adm-btn adm-btn--small"
                          disabled={busy}
                          onClick={() =>
                            act(async () => {
                              await apiFetch(`${base}/extension-deliveries/${d.id}/retry`, {
                                method: 'POST',
                              });
                              await reload();
                              return 'イベントを送り直します';
                            })
                          }
                        >
                          送り直す
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </details>
    </article>
  );
}

export function ExtensionsClient({
  orgId,
  siteId,
  canManage,
}: {
  orgId: string;
  siteId: string;
  canManage: boolean;
}) {
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const [installations, setInstallations] = useState<Installation[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [i, c] = await Promise.all([
      apiFetch<{ installations: Installation[] }>(`${base}/extensions`),
      apiFetch<{ extensions: CatalogEntry[] }>(`${base}/extensions/catalog`),
    ]);
    setInstallations(i.installations);
    setCatalog(c.extensions);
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

  const available = (catalog ?? []).filter((c) => !c.installationId);
  const entry = available.find((c) => c.extensionId === installing);

  return (
    <div className="adm-stack ext-admin">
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

      <section className="adm-stack" aria-label="導入済みの拡張">
        <h2 className="adm-h2" style={{ margin: 0 }}>
          導入済み
        </h2>
        {installations === null ? (
          <p className="adm-muted">読み込み中…</p>
        ) : installations.length === 0 ? (
          <p className="adm-muted" data-testid="installations-empty">
            まだ拡張は導入されていません。下のカタログから選べます。
          </p>
        ) : (
          installations.map((inst) => (
            <InstallationCard
              key={inst.id}
              inst={inst}
              canManage={canManage}
              busy={busy}
              act={act}
              base={base}
              reload={load}
            />
          ))
        )}
      </section>

      <section className="adm-stack" aria-label="拡張のカタログ">
        <h2 className="adm-h2" style={{ margin: 0 }}>
          カタログ
        </h2>
        <p className="adm-muted" style={{ margin: 0 }}>
          運営者の審査で承認された拡張です。導入するときに、拡張に与える権限を確認して同意します。
        </p>
        {catalog === null ? (
          <p className="adm-muted">読み込み中…</p>
        ) : available.length === 0 ? (
          <p className="adm-muted">導入できる拡張はほかにありません。</p>
        ) : (
          <ul className="ext-admin__catalog">
            {available.map((c) => (
              <li
                key={c.extensionId}
                className="adm-card adm-stack"
                data-testid={`catalog-${c.slug}`}
              >
                <div className="adm-row" style={{ justifyContent: 'space-between' }}>
                  <strong>
                    {c.name} {c.official && <span className="adm-badge">公式</span>}
                  </strong>
                  <span className="adm-muted">
                    版 {c.latest.version}・提供：
                    {c.publisher.url ? (
                      <a href={c.publisher.url} target="_blank" rel="noopener noreferrer">
                        {c.publisher.name}
                      </a>
                    ) : (
                      c.publisher.name
                    )}
                  </span>
                </div>
                <p style={{ margin: 0 }}>{c.description}</p>
                <small className="adm-muted">
                  権限：{c.permissions.map((p) => p.label).join('・') || 'なし'}
                  {c.privacyPolicyUrl && (
                    <>
                      ・
                      <a href={c.privacyPolicyUrl} target="_blank" rel="noopener noreferrer">
                        プライバシーポリシー
                      </a>
                    </>
                  )}
                  {c.supportUrl && (
                    <>
                      ・
                      <a href={c.supportUrl} target="_blank" rel="noopener noreferrer">
                        サポート
                      </a>
                    </>
                  )}
                </small>
                {canManage && installing !== c.extensionId && (
                  <div>
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={busy}
                      onClick={() => setInstalling(c.extensionId)}
                    >
                      {c.name}を導入
                    </button>
                  </div>
                )}
                {entry && entry.extensionId === c.extensionId && (
                  <ConsentPanel
                    title={`${c.name}を導入する`}
                    permissions={c.permissions}
                    fields={c.settings}
                    initial={initialSettingValues(c.settings)}
                    submitLabel="同意して導入"
                    busy={busy}
                    idPrefix={`install-${c.slug}`}
                    onCancel={() => setInstalling(null)}
                    onSubmit={async (settings) => {
                      let fieldErrors: Record<string, string> | null = null;
                      await act(async () => {
                        try {
                          const r = await apiFetch<{ installation: { version: string } }>(
                            `${base}/extensions`,
                            {
                              body: {
                                extensionId: c.extensionId,
                                versionId: c.latest.id,
                                acceptedPermissions: c.permissions.map((p) => p.key),
                                settings,
                              },
                            },
                          );
                          setInstalling(null);
                          await load();
                          return `${c.name}（版 ${r.installation.version}）を導入しました`;
                        } catch (err) {
                          if (err instanceof ApiError && err.code === 'settings_invalid')
                            fieldErrors =
                              (err.details as { fields?: Record<string, string> })?.fields ?? null;
                          throw err;
                        }
                      });
                      return fieldErrors;
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
