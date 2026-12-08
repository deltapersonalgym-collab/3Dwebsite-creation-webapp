'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey, Translate } from '@/i18n/t';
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
  purpose: string;
  purposeLabel: string;
  pagePath: string;
  fields: { name: string; label: string; value: string }[];
  duplicateCount: number;
  createdAt: string;
  deliveries: Delivery[];
}

const CHANNEL: Record<Channel, MessageKey> = {
  notify_email: 'content.forms.channel.notify_email',
  webhook: 'content.forms.channel.webhook',
  document_email: 'content.forms.channel.document_email',
};
const STATUS: Record<DeliveryStatus, { label: MessageKey; cls: string }> = {
  pending: { label: 'content.forms.delivery.pending', cls: '' },
  sent: { label: 'content.forms.delivery.sent', cls: 'adm-badge--ok' },
  retrying: { label: 'content.forms.delivery.retrying', cls: 'adm-badge--warn' },
  failed: { label: 'content.forms.delivery.failed', cls: 'adm-badge--danger' },
  paused: { label: 'content.forms.delivery.paused', cls: 'adm-badge--warn' },
  skipped: { label: 'content.forms.delivery.skipped', cls: '' },
};
const PURPOSE: Record<FormInfo['purpose'], MessageKey> = {
  inquiry: 'content.forms.purpose.inquiry',
  document_request: 'content.forms.purpose.document_request',
  reservation: 'content.forms.purpose.reservation',
};

/** 用途の名前（未知の用途はサーバーの表示名のまま） */
function purposeLabel(t: Translate, purpose: string, fallback: string): string {
  return Object.hasOwn(PURPOSE, purpose) ? t(PURPOSE[purpose as FormInfo['purpose']]) : fallback;
}

/** 配送の状態（メールは送信段階の結果も見る。模擬送信は届いていないと明示する） */
function deliveryState(d: Delivery): { label: MessageKey; cls: string } {
  if (d.status === 'sent' && d.mail) {
    if (d.mail.status === 'sent' && d.mail.simulated)
      return { label: 'content.forms.delivery.mailSimulated', cls: 'adm-badge--warn' };
    if (d.mail.status !== 'sent')
      return d.mail.error
        ? { label: 'content.forms.delivery.mailFailed', cls: 'adm-badge--danger' }
        : { label: 'content.forms.delivery.mailPending', cls: '' };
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
  const t = useT();
  const format = useFormat();
  const fmt = (s: string) => format.dateTime(s, { style: 'short' });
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
    load().catch((e) =>
      setError(e instanceof ApiError ? e.message : t('content.shared.loadFailed')),
    );
  }, [load]);

  async function act(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('content.shared.failed'));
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
      return t('content.forms.notice.saved');
    });

  const pause = (paused: boolean) =>
    act(async () => {
      const r = await apiFetch<{ resumed: number }>(`${base}/forms/webhook-pause`, {
        body: { paused },
      });
      await load();
      return paused
        ? t('content.forms.notice.paused')
        : t('content.forms.notice.resumed', { count: r.resumed });
    });

  const rotate = () =>
    act(async () => {
      if (!confirm(t('content.forms.notice.rotateConfirm'))) return null;
      const r = await apiFetch<{ webhookSecret: string }>(`${base}/forms/webhook-secret`, {
        method: 'POST',
      });
      setSecret(r.webhookSecret);
      return t('content.forms.notice.rotated');
    });

  const retry = (d: Delivery) =>
    act(async () => {
      await apiFetch(`${base}/form-deliveries/${d.id}/retry`, { method: 'POST' });
      await loadSubs();
      return t('content.forms.notice.retrying', { channel: t(CHANNEL[d.channel]) });
    });

  const remove = (s: Submission) =>
    act(async () => {
      if (!confirm(t('content.forms.notice.removeConfirm'))) return null;
      await apiFetch(`${base}/form-submissions/${s.id}`, { method: 'DELETE' });
      await loadSubs();
      return t('content.forms.notice.removed');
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
          <strong>{t('content.forms.secret.heading')}</strong>
          <p>{t('content.forms.secret.body')}</p>
          <code className="forms-admin__secret">{secret}</code>
          <div>
            <button className="adm-btn adm-btn--small" onClick={() => setSecret(null)}>
              {t('content.forms.secret.close')}
            </button>
          </div>
        </div>
      )}

      <section className="adm-card adm-stack" aria-label={t('content.forms.settings.heading')}>
        <h2 className="adm-h2">{t('content.forms.settings.heading')}</h2>
        {settings === null ? (
          <p className="adm-muted">{t('common.loading')}</p>
        ) : (
          <>
            {settings.forms.length === 0 ? (
              <p className="adm-muted">{t('content.forms.settings.noForms')}</p>
            ) : (
              <ul className="forms-admin__forms">
                {settings.forms.map((f) => (
                  <li key={f.sectionId}>
                    <span className="adm-badge">{purposeLabel(t, f.purpose, f.purposeLabel)}</span>{' '}
                    {f.heading}
                    <span className="adm-muted">
                      {t('content.forms.settings.formPage', { page: f.pageTitle })}
                    </span>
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
                <span>{t('content.forms.settings.notifyEmails')}</span>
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
                <span>{t('content.forms.settings.webhookUrl')}</span>
                <input
                  name="webhookUrl"
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  disabled={!canManage}
                  placeholder="https://crm.example.com/hooks/mirai"
                />
                <small className="adm-muted">{t('content.forms.settings.webhookHint')}</small>
              </label>
              {documentForms.map((f) => {
                const current = settings.documents.find((d) => d.sectionId === f.sectionId);
                return (
                  <div key={f.sectionId} className="adm-field">
                    <label htmlFor={`doc-${f.sectionId}`}>
                      {t('content.forms.settings.document', { heading: f.heading })}
                    </label>
                    <select
                      id={`doc-${f.sectionId}`}
                      value={docs[f.sectionId] ?? ''}
                      disabled={!canManage}
                      onChange={(e) => setDocs({ ...docs, [f.sectionId]: e.target.value })}
                    >
                      <option value="">{t('content.forms.settings.noDocument')}</option>
                      {current && !documentsAssets.some((a) => a.asset.id === current.assetId) && (
                        <option value={current.assetId}>
                          {current.filename || t('content.forms.settings.loadingFile')}
                        </option>
                      )}
                      {documentsAssets.map((a) => (
                        <option key={a.asset.id} value={a.asset.id}>
                          {a.asset.name}
                        </option>
                      ))}
                    </select>
                    {current && (
                      <small className="adm-muted">
                        {t('content.forms.settings.sending', {
                          filename: current.filename,
                          version: String(current.version),
                        })}
                        {current.missing && t('content.forms.settings.missing')}
                        {current.latestVersion !== null && canManage && (
                          <>
                            {t('content.forms.settings.newVersion', {
                              version: String(current.latestVersion),
                            })}{' '}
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
                                  return t('content.forms.notice.documentRefreshed');
                                })
                              }
                            >
                              {t('content.forms.settings.sendLatest')}
                            </button>
                          </>
                        )}
                      </small>
                    )}
                    {!f.hasRequiredEmail && (
                      <small className="adm-muted">
                        {t('content.forms.settings.noRequiredEmail')}
                      </small>
                    )}
                    {documentsAssets.length === 0 && (
                      <small className="adm-muted">
                        {t('content.forms.settings.noDocsBefore')}
                        <Link href={`/app/${orgSlug}/assets`}>
                          {t('content.forms.settings.noDocsLink')}
                        </Link>
                        {t('content.forms.settings.noDocsAfter')}
                      </small>
                    )}
                  </div>
                );
              })}
              {canManage && (
                <div>
                  <button className="adm-btn adm-btn--primary" type="submit" disabled={busy}>
                    {t('common.save')}
                  </button>
                </div>
              )}
            </form>
            {settings.webhook && (
              <div className="adm-row forms-admin__webhook" data-testid="webhook-state">
                <span>
                  {t('content.forms.settings.webhookState', { host: settings.webhook.host })}
                  {settings.webhook.paused ? (
                    <span className="adm-badge adm-badge--warn">
                      {t('content.forms.settings.paused')}
                    </span>
                  ) : (
                    <span className="adm-badge adm-badge--ok">
                      {t('content.forms.settings.active')}
                    </span>
                  )}
                  {settings.pausedDeliveries > 0 &&
                    t('content.forms.settings.held', { count: settings.pausedDeliveries })}
                </span>
                {canManage && (
                  <>
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={busy}
                      onClick={() => pause(!settings.webhook!.paused)}
                    >
                      {settings.webhook.paused
                        ? t('content.forms.settings.resume')
                        : t('content.forms.settings.pause')}
                    </button>
                    <button className="adm-btn adm-btn--small" disabled={busy} onClick={rotate}>
                      {t('content.forms.settings.rotate')}
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </section>

      <section className="adm-card adm-stack" aria-label={t('content.forms.list.heading')}>
        <div className="adm-row" style={{ justifyContent: 'space-between' }}>
          <h2 className="adm-h2" style={{ margin: 0 }}>
            {t('content.forms.list.heading')}
          </h2>
          <button
            className="adm-btn adm-btn--small"
            disabled={busy}
            onClick={() => act(async () => (await loadSubs(), null))}
          >
            {t('content.forms.list.refresh')}
          </button>
        </div>
        {subs === null ? (
          <p className="adm-muted">{t('common.loading')}</p>
        ) : subs.length === 0 ? (
          <p className="adm-muted" data-testid="submissions-empty">
            {t('content.forms.list.empty')}
          </p>
        ) : (
          <div className="forms-admin__scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th scope="col">{t('content.forms.list.colReceived')}</th>
                  <th scope="col">{t('content.forms.list.colContent')}</th>
                  <th scope="col">{t('content.forms.list.colDelivery')}</th>
                  {canManage && <th scope="col" />}
                </tr>
              </thead>
              <tbody>
                {subs.map((s) => (
                  <tr key={s.id} data-testid="submission">
                    <td>
                      <div>{fmt(s.createdAt)}</div>
                      <div className="adm-muted">
                        {t('content.forms.list.form', {
                          purpose: purposeLabel(t, s.purpose, s.purposeLabel),
                          heading: s.formHeading,
                        })}
                      </div>
                      <div className="adm-muted">
                        {t('content.forms.list.pathId', { path: s.pagePath, id: s.id.slice(0, 8) })}
                      </div>
                      {s.duplicateCount > 0 && (
                        <div className="adm-muted">
                          {t('content.forms.list.duplicate', { count: s.duplicateCount })}
                        </div>
                      )}
                    </td>
                    <td>
                      <dl className="forms-admin__fields">
                        {s.fields.map((f) => (
                          <div key={f.name}>
                            <dt>{f.label}</dt>
                            <dd>
                              {f.value || (
                                <span className="adm-muted">
                                  {t('content.forms.list.notEntered')}
                                </span>
                              )}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </td>
                    <td>
                      {s.deliveries.length === 0 ? (
                        <span className="adm-muted">{t('content.forms.list.noDeliveries')}</span>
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
                                {t('content.forms.list.target', {
                                  channel: t(CHANNEL[d.channel]),
                                  target: d.target,
                                })}{' '}
                                <span className={`adm-badge ${st.cls}`}>{t(st.label)}</span>
                                {d.attempts > 1 && (
                                  <span className="adm-muted">
                                    {' '}
                                    {t('content.forms.list.attempts', { count: d.attempts })}
                                  </span>
                                )}
                                {err && <div className="adm-muted">{err}</div>}
                                {canManage && d.canRetry && (
                                  <button
                                    className="adm-btn adm-btn--small"
                                    disabled={busy}
                                    onClick={() => retry(d)}
                                  >
                                    {t('content.forms.list.retry')}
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
                          {t('common.delete')}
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
              {t('content.forms.list.more')}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
