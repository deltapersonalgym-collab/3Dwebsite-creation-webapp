'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { useAssets } from '../AssetPicker';

type Channel = 'notify_email' | 'webhook' | 'document_email';
type DeliveryStatus = 'pending' | 'sent' | 'retrying' | 'failed' | 'paused' | 'skipped';
interface FormInfo {
  sectionId: string;
  pageTitle: string;
  heading: string;
  purpose: 'inquiry' | 'document_request' | 'reservation';
  purposeLabel: string;
  hasRequiredEmail: boolean;
}
interface Settings {
  notifyEmails: string[];
  webhook: { url: string; host: string; paused: boolean; hasSecret: boolean } | null;
  documents: {
    sectionId: string;
    assetId: string;
    version: number;
    filename: string;
    latestVersion: number | null;
    missing: boolean;
  }[];
  forms: FormInfo[];
  pausedDeliveries: number;
  updatedAt: string | null;
}
interface Delivery {
  id: string;
  channel: Channel;
  target: string;
  status: DeliveryStatus;
  attempts: number;
  lastError: { code: string; message: string; httpStatus?: number } | null;
  sentAt: string | null;
  mail: { status: 'pending' | 'sent' | 'failed'; simulated: boolean; error: string | null } | null;
  canRetry: boolean;
}
interface Submission {
  id: string;
  formHeading: string;
  purposeLabel: string;
  pagePath: string;
  fields: { name: string; label: string; value: string }[];
  duplicateCount: number;
  createdAt: string;
  deliveries: Delivery[];
}

const CHANNEL: Record<Channel, string> = {
  notify_email: '通知メール',
  webhook: 'CRM',
  document_email: '資料',
};
const STATUS: Record<DeliveryStatus, { label: string; cls: string }> = {
  pending: { label: '送信待ち', cls: '' },
  sent: { label: '送信済み', cls: 'adm-badge--ok' },
  retrying: { label: '再試行待ち', cls: 'adm-badge--warn' },
  failed: { label: '失敗', cls: 'adm-badge--danger' },
  paused: { label: '一時停止中', cls: 'adm-badge--warn' },
  skipped: { label: '送らず', cls: '' },
};

const fmt = (s: string) =>
  new Date(s).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' });

/** 配送の状態（メールは送信段階の結果も見る。模擬送信は届いていないと明示する） */
function deliveryState(d: Delivery): { label: string; cls: string } {
  if (d.status === 'sent' && d.mail) {
    if (d.mail.status === 'sent' && d.mail.simulated)
      return { label: '模擬送信（届いていません）', cls: 'adm-badge--warn' };
    if (d.mail.status !== 'sent')
      return d.mail.error
        ? { label: 'メール送信に失敗', cls: 'adm-badge--danger' }
        : { label: 'メール送信待ち', cls: '' };
  }
  return STATUS[d.status];
}

export function FormsClient({
  orgId,
  orgSlug,
  siteId,
  canManage,
}: {
  orgId: string;
  orgSlug: string;
  siteId: string;
  canManage: boolean;
}) {
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const [settings, setSettings] = useState<Settings | null>(null);
  const [subs, setSubs] = useState<Submission[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const documentsAssets = useAssets(orgId, 'document');

  // 編集中の値
  const [emails, setEmails] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [docs, setDocs] = useState<Record<string, string>>({});

  const applySettings = useCallback((s: Settings) => {
    setSettings(s);
    setEmails(s.notifyEmails.join('\n'));
    setWebhookUrl(s.webhook?.url ?? '');
    setDocs(Object.fromEntries(s.documents.map((d) => [d.sectionId, d.assetId])));
  }, []);

  const loadSubs = useCallback(async () => {
    const r = await apiFetch<{ submissions: Submission[]; nextBefore: string | null }>(
      `${base}/form-submissions`,
    );
    setSubs(r.submissions);
    setNextBefore(r.nextBefore);
  }, [base]);
  const load = useCallback(async () => {
    const r = await apiFetch<{ settings: Settings }>(`${base}/forms`);
    applySettings(r.settings);
    await loadSubs();
  }, [base, applySettings, loadSubs]);
  useEffect(() => {
    load().catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'));
  }, [load]);

  async function act(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '失敗しました');
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    act(async () => {
      const r = await apiFetch<{ settings: Settings; webhookSecret: string | null }>(
        `${base}/forms`,
        {
          method: 'PUT',
          body: {
            notifyEmails: emails
              .split(/[\s,、]+/)
              .map((s) => s.trim())
              .filter(Boolean),
            webhookUrl: webhookUrl.trim() || null,
            documents: Object.fromEntries(Object.entries(docs).filter(([, v]) => v)),
          },
        },
      );
      applySettings(r.settings);
      setSecret(r.webhookSecret);
      return '受信設定を保存しました';
    });

  const pause = (paused: boolean) =>
    act(async () => {
      const r = await apiFetch<{ resumed: number }>(`${base}/forms/webhook-pause`, {
        body: { paused },
      });
      await load();
      return paused
        ? 'CRM への送信を一時停止しました。届いた受信は保留し、再開したときに送ります'
        : `CRM への送信を再開しました（保留していた ${r.resumed} 件を送ります）`;
    });

  const rotate = () =>
    act(async () => {
      if (!confirm('署名用の鍵を作り直しますか？ CRM 側の設定も新しい鍵に変える必要があります'))
        return null;
      const r = await apiFetch<{ webhookSecret: string }>(`${base}/forms/webhook-secret`, {
        method: 'POST',
      });
      setSecret(r.webhookSecret);
      return '署名用の鍵を作り直しました';
    });

  const retry = (d: Delivery) =>
    act(async () => {
      await apiFetch(`${base}/form-deliveries/${d.id}/retry`, { method: 'POST' });
      await loadSubs();
      return `${CHANNEL[d.channel]}を送り直します`;
    });

  const remove = (s: Submission) =>
    act(async () => {
      if (!confirm('この受信を削除しますか？ 元に戻せません')) return null;
      await apiFetch(`${base}/form-submissions/${s.id}`, { method: 'DELETE' });
      await loadSubs();
      return '受信を削除しました';
    });

  const more = () =>
    act(async () => {
      const r = await apiFetch<{ submissions: Submission[]; nextBefore: string | null }>(
        `${base}/form-submissions?before=${encodeURIComponent(nextBefore ?? '')}`,
      );
      setSubs((prev) => [...(prev ?? []), ...r.submissions]);
      setNextBefore(r.nextBefore);
      return null;
    });

  const documentForms = (settings?.forms ?? []).filter((f) => f.purpose === 'document_request');

  return (
    <div className="adm-stack forms-admin">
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
        <div className="adm-alert adm-alert--warn" data-testid="webhook-secret">
          <strong>CRM 連携の署名用の鍵（この画面でだけ表示します）</strong>
          <p>CRM 側で X-Mirai-Signature の検証に使います。安全な場所に保管してください。</p>
          <code className="forms-admin__secret">{secret}</code>
          <div>
            <button className="adm-btn adm-btn--small" onClick={() => setSecret(null)}>
              保管したので閉じる
            </button>
          </div>
        </div>
      )}

      <section className="adm-card adm-stack" aria-label="受信設定">
        <h2 className="adm-h2">受信設定</h2>
        {settings === null ? (
          <p className="adm-muted">読み込み中…</p>
        ) : (
          <>
            {settings.forms.length === 0 ? (
              <p className="adm-muted">
                下書きにフォームがありません。制作スタジオで「お問い合わせ・資料請求」のセクションを追加してください。
              </p>
            ) : (
              <ul className="forms-admin__forms">
                {settings.forms.map((f) => (
                  <li key={f.sectionId}>
                    <span className="adm-badge">{f.purposeLabel}</span> {f.heading}
                    <span className="adm-muted">（{f.pageTitle}）</span>
                  </li>
                ))}
              </ul>
            )}
            <form
              className="adm-stack"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <label className="adm-field">
                <span>通知メールの宛先（1行に1件、10件まで）</span>
                <textarea
                  name="notifyEmails"
                  value={emails}
                  onChange={(e) => setEmails(e.target.value)}
                  disabled={!canManage}
                  rows={3}
                  placeholder="sales@example.co.jp"
                />
              </label>
              <label className="adm-field">
                <span>CRM 連携（Webhook の URL）</span>
                <input
                  name="webhookUrl"
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  disabled={!canManage}
                  placeholder="https://crm.example.com/hooks/mirai"
                />
                <small className="adm-muted">
                  受信のたびに JSON を POST します（署名 X-Mirai-Signature、再送の識別
                  Idempotency-Key 付き）。失敗したときは間隔をあけて最大8回まで送り直します。
                </small>
              </label>
              {documentForms.map((f) => {
                const current = settings.documents.find((d) => d.sectionId === f.sectionId);
                return (
                  <div key={f.sectionId} className="adm-field">
                    <label htmlFor={`doc-${f.sectionId}`}>資料：{f.heading}</label>
                    <select
                      id={`doc-${f.sectionId}`}
                      value={docs[f.sectionId] ?? ''}
                      disabled={!canManage}
                      onChange={(e) => setDocs({ ...docs, [f.sectionId]: e.target.value })}
                    >
                      <option value="">（送らない）</option>
                      {current && !documentsAssets.some((a) => a.asset.id === current.assetId) && (
                        <option value={current.assetId}>{current.filename || '読み込み中'}</option>
                      )}
                      {documentsAssets.map((a) => (
                        <option key={a.asset.id} value={a.asset.id}>
                          {a.asset.name}
                        </option>
                      ))}
                    </select>
                    {current && (
                      <small className="adm-muted">
                        送付中：{current.filename}（v{current.version}）
                        {current.missing && '・素材が削除されています。別の資料を選んでください'}
                        {current.latestVersion !== null && canManage && (
                          <>
                            ・新しい版 v{current.latestVersion} があります{' '}
                            <button
                              type="button"
                              className="adm-btn adm-btn--small"
                              disabled={busy}
                              onClick={() =>
                                act(async () => {
                                  const r = await apiFetch<{ settings: Settings }>(
                                    `${base}/forms/documents/${f.sectionId}/refresh`,
                                    { method: 'POST' },
                                  );
                                  applySettings(r.settings);
                                  return '資料を最新版に差し替えました';
                                })
                              }
                            >
                              最新版を送る
                            </button>
                          </>
                        )}
                      </small>
                    )}
                    {!f.hasRequiredEmail && (
                      <small className="adm-muted">
                        このフォームには必須のメールアドレスの項目がないため、資料を送れない場合があります。
                      </small>
                    )}
                    {documentsAssets.length === 0 && (
                      <small className="adm-muted">
                        文書の素材がありません。<Link href={`/app/${orgSlug}/assets`}>素材</Link>
                        から PDF などを追加してください。
                      </small>
                    )}
                  </div>
                );
              })}
              {canManage && (
                <div>
                  <button className="adm-btn adm-btn--primary" type="submit" disabled={busy}>
                    保存
                  </button>
                </div>
              )}
            </form>
            {settings.webhook && (
              <div className="adm-row forms-admin__webhook" data-testid="webhook-state">
                <span>
                  CRM（{settings.webhook.host}）：
                  {settings.webhook.paused ? (
                    <span className="adm-badge adm-badge--warn">一時停止中</span>
                  ) : (
                    <span className="adm-badge adm-badge--ok">送信中</span>
                  )}
                  {settings.pausedDeliveries > 0 && `（保留 ${settings.pausedDeliveries} 件）`}
                </span>
                {canManage && (
                  <>
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={busy}
                      onClick={() => pause(!settings.webhook!.paused)}
                    >
                      {settings.webhook.paused ? '再開して保留分を送る' : '一時停止'}
                    </button>
                    <button className="adm-btn adm-btn--small" disabled={busy} onClick={rotate}>
                      署名用の鍵を作り直す
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </section>

      <section className="adm-card adm-stack" aria-label="受信一覧">
        <div className="adm-row" style={{ justifyContent: 'space-between' }}>
          <h2 className="adm-h2" style={{ margin: 0 }}>
            受信一覧
          </h2>
          <button
            className="adm-btn adm-btn--small"
            disabled={busy}
            onClick={() => act(async () => (await loadSubs(), null))}
          >
            最新の状態に更新
          </button>
        </div>
        {subs === null ? (
          <p className="adm-muted">読み込み中…</p>
        ) : subs.length === 0 ? (
          <p className="adm-muted" data-testid="submissions-empty">
            まだ受信はありません。
          </p>
        ) : (
          <div className="forms-admin__scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th scope="col">受付</th>
                  <th scope="col">内容</th>
                  <th scope="col">送付・連携</th>
                  {canManage && <th scope="col" />}
                </tr>
              </thead>
              <tbody>
                {subs.map((s) => (
                  <tr key={s.id} data-testid="submission">
                    <td>
                      <div>{fmt(s.createdAt)}</div>
                      <div className="adm-muted">
                        {s.purposeLabel}：{s.formHeading}
                      </div>
                      <div className="adm-muted">
                        {s.pagePath}・#{s.id.slice(0, 8)}
                      </div>
                      {s.duplicateCount > 0 && (
                        <div className="adm-muted">
                          同じ内容の再送 {s.duplicateCount} 回（1件として記録）
                        </div>
                      )}
                    </td>
                    <td>
                      <dl className="forms-admin__fields">
                        {s.fields.map((f) => (
                          <div key={f.name}>
                            <dt>{f.label}</dt>
                            <dd>{f.value || <span className="adm-muted">（未入力）</span>}</dd>
                          </div>
                        ))}
                      </dl>
                    </td>
                    <td>
                      {s.deliveries.length === 0 ? (
                        <span className="adm-muted">送り先なし（この画面でだけ確認できます）</span>
                      ) : (
                        <ul className="forms-admin__deliveries">
                          {s.deliveries.map((d) => {
                            const st = deliveryState(d);
                            const err =
                              d.status !== 'sent'
                                ? d.lastError?.message
                                : d.mail && d.mail.status !== 'sent'
                                  ? d.mail.error
                                  : null;
                            return (
                              <li
                                key={d.id}
                                data-testid="delivery"
                                data-channel={d.channel}
                                data-status={d.status}
                              >
                                {CHANNEL[d.channel]}（{d.target}）{' '}
                                <span className={`adm-badge ${st.cls}`}>{st.label}</span>
                                {d.attempts > 1 && (
                                  <span className="adm-muted"> {d.attempts}回目</span>
                                )}
                                {err && <div className="adm-muted">{err}</div>}
                                {canManage && d.canRetry && (
                                  <button
                                    className="adm-btn adm-btn--small"
                                    disabled={busy}
                                    onClick={() => retry(d)}
                                  >
                                    送り直す
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </td>
                    {canManage && (
                      <td>
                        <button
                          className="adm-btn adm-btn--small adm-btn--danger"
                          disabled={busy}
                          onClick={() => remove(s)}
                        >
                          削除
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {nextBefore && (
          <div>
            <button className="adm-btn" disabled={busy} onClick={more}>
              さらに表示
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
