'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { PlanFeatureDetails } from '@/server/billing/entitlements';
import { PLANS } from '@/server/billing/plans';

interface ExportView {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'expired';
  statusLabel: string;
  requestedByName: string;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  totalBytes: number;
  parts: { index: number; bytes: number; files: number }[];
  error: { code: string; message: string } | null;
}

interface DeletionStatus {
  scheduledFor: string | null;
  requestedAt: string | null;
  requestedByName: string | null;
  graceDays: number;
  blocker: { code: string; message: string } | null;
  canRequest: boolean;
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function SettingsClient(props: {
  org: { id: string; name: string; slug: string; requirePublishApproval: boolean };
  canManage: boolean;
  canExport: boolean;
  isOwner: boolean;
  readOnly: boolean;
  /** The plan does not include required approvals. A requirement from an earlier plan stays in force */
  approvalsMissing: PlanFeatureDetails | null;
  exports: ExportView[];
  deletion: DeletionStatus;
  /** Further settings, shown between the approval setting and the data export */
  children?: ReactNode;
}) {
  const t = useT();
  const fmt = useFormat();
  const dateTime = (iso: string | null) => (iso ? fmt.dateTime(iso, { style: 'long' }) : '');
  /** 削除を止めている理由を理由コードから表示する（知らないコードはサーバーの文言のまま） */
  const blockerText = (b: { code: string; message: string }) => {
    const key = `org.blockers.delete.${b.code}` as MessageKey;
    const text = t(key, { org: props.org.name });
    return text === key ? b.message : text;
  };
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [exports, setExports] = useState(props.exports);
  const [requireApproval, setRequireApproval] = useState(props.org.requirePublishApproval);
  const upgrade = useUpgradePrompt(props.org.id);
  const base = `/api/v1/orgs/${props.org.id}`;
  const working = exports.some((x) => x.status === 'queued' || x.status === 'running');

  // 作成中の書き出しは、終わるまで数秒ごとに状態を読み直す
  useEffect(() => {
    if (!working) return;
    const t = setInterval(async () => {
      try {
        const r = await apiFetch<{ exports: ExportView[] }>(`${base}/exports`);
        setExports(r.exports);
      } catch {
        // 次の読み直しで再試行する
      }
    }, 3000);
    return () => clearInterval(t);
  }, [working, base]);

  const run = async (fn: () => Promise<unknown>, ok: string, reload = true) => {
    try {
      await fn();
      setMessage({ kind: 'ok', text: ok });
      if (reload) window.location.reload();
    } catch (e) {
      if (upgrade.show(e)) return;
      setMessage({
        kind: 'error',
        text: e instanceof ApiError ? e.message : t('org.settings.failed'),
      });
    }
  };

  return (
    <div className="adm-stack">
      {upgrade.element}
      {message && (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`adm-alert adm-alert--${message.kind}`}
        >
          {message.text}
        </div>
      )}

      <section className="adm-card adm-stack" aria-labelledby="org-info">
        <h2 className="adm-h2" id="org-info">
          {t('org.settings.info')}
        </h2>
        {props.canManage ? (
          <AsyncForm
            submitLabel={t('org.settings.save')}
            onSubmit={async (data) => {
              const slug = String(data.get('slug'));
              await apiFetch(base, {
                method: 'PATCH',
                body: { name: String(data.get('name')), slug },
              });
              window.location.assign(`/app/${slug}/settings`);
            }}
          >
            <Field label={t('org.settings.name')}>
              <input className="adm-input" name="name" defaultValue={props.org.name} required />
            </Field>
            <Field label={t('org.settings.slug')}>
              <input className="adm-input" name="slug" defaultValue={props.org.slug} required />
            </Field>
          </AsyncForm>
        ) : (
          <p>{t('org.settings.summary', { name: props.org.name, slug: props.org.slug })}</p>
        )}
      </section>

      <section className="adm-card adm-stack" aria-labelledby="approval">
        <h2 className="adm-h2" id="approval">
          {t('org.settings.approval')}
        </h2>
        <p className="adm-muted">{t('org.settings.approvalHelp')}</p>
        <label className="adm-row">
          <input
            type="checkbox"
            data-testid="require-approval"
            checked={requireApproval}
            disabled={!props.canManage || props.readOnly}
            onChange={(e) => {
              const next = e.target.checked;
              void run(
                async () => {
                  const r = await apiFetch<{ org: { requirePublishApproval: boolean } }>(base, {
                    method: 'PATCH',
                    body: { requirePublishApproval: next },
                  });
                  setRequireApproval(r.org.requirePublishApproval);
                },
                next ? t('org.settings.approvalOn') : t('org.settings.approvalOff'),
                false,
              );
            }}
          />
          <span>{t('org.settings.approvalLabel')}</span>
        </label>
        <p
          className={`adm-alert ${requireApproval ? 'adm-alert--warn' : ''}`}
          data-testid="approval-separate"
          style={{ margin: 0 }}
        >
          {t('org.settings.approvalSeparate')}
        </p>
        {requireApproval && props.approvalsMissing && (
          <p className="adm-muted">
            {t('org.settings.approvalKept', {
              plan: PLANS[props.approvalsMissing.requiredPlan].name,
            })}
          </p>
        )}
        {!props.canManage && <p className="adm-muted">{t('org.settings.approvalManagersOnly')}</p>}
      </section>

      {props.children}

      {props.canExport && (
        <section className="adm-card adm-stack" aria-labelledby="export">
          <h2 className="adm-h2" id="export">
            {t('org.settings.export')}
          </h2>
          <p className="adm-muted">{t('org.settings.exportHelp')}</p>
          <div className="adm-row">
            <button
              className="adm-btn adm-btn--primary"
              disabled={working}
              onClick={() =>
                run(
                  async () => {
                    await apiFetch(`${base}/exports`, { method: 'POST', body: {} });
                    const r = await apiFetch<{ exports: ExportView[] }>(`${base}/exports`);
                    setExports(r.exports);
                  },
                  t('org.settings.exportQueued'),
                  false,
                )
              }
            >
              {working ? t('org.settings.exporting') : t('org.settings.exportStart')}
            </button>
          </div>
          {exports.length > 0 && (
            <div className="adm-scroll">
              <table className="adm-table" data-testid="exports">
                <thead>
                  <tr>
                    <th>{t('org.settings.colRequest')}</th>
                    <th>{t('org.settings.colStatus')}</th>
                    <th>{t('org.settings.colDownload')}</th>
                  </tr>
                </thead>
                <tbody>
                  {exports.map((x) => (
                    <tr key={x.id}>
                      <td>
                        {dateTime(x.createdAt)}
                        <br />
                        <span className="adm-muted">{x.requestedByName}</span>
                      </td>
                      <td>
                        <span
                          className={`adm-badge ${
                            x.status === 'succeeded'
                              ? 'adm-badge--ok'
                              : x.status === 'failed'
                                ? 'adm-badge--danger'
                                : 'adm-badge--warn'
                          }`}
                        >
                          {t(`org.settings.exportStatus.${x.status}`)}
                        </span>
                        {x.error && <div className="adm-muted">{x.error.message}</div>}
                        {x.status === 'succeeded' && x.expiresAt && (
                          <div className="adm-muted">
                            {t('org.settings.exportUntil', { date: dateTime(x.expiresAt) })}
                          </div>
                        )}
                      </td>
                      <td>
                        {x.status === 'succeeded' &&
                          x.parts.map((p) => (
                            <div key={p.index}>
                              <a
                                href={`${base}/exports/${x.id}/parts/${p.index}`}
                                download
                                data-testid="export-part"
                              >
                                {t('org.settings.exportPart', {
                                  index: p.index,
                                  total: x.parts.length,
                                  size: mb(p.bytes),
                                })}
                              </a>
                            </div>
                          ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <section className="adm-card adm-stack" aria-labelledby="deletion">
        <h2 className="adm-h2" id="deletion">
          {t('org.settings.deletion')}
        </h2>
        {props.deletion.scheduledFor ? (
          <>
            <div
              role="alert"
              className="adm-alert adm-alert--error"
              data-testid="deletion-scheduled"
            >
              {t('org.settings.deletionScheduled', {
                at: dateTime(props.deletion.scheduledFor),
                name: props.deletion.requestedByName ?? t('org.settings.deletionOwner'),
                requestedAt: dateTime(props.deletion.requestedAt),
              })}
            </div>
            {props.isOwner ? (
              <div className="adm-row">
                <button
                  className="adm-btn adm-btn--primary"
                  onClick={() =>
                    run(
                      () => apiFetch(`${base}/deletion`, { method: 'DELETE' }),
                      t('org.settings.deletionCanceled'),
                    )
                  }
                >
                  {t('org.settings.deletionCancel')}
                </button>
              </div>
            ) : (
              <p className="adm-muted">{t('org.settings.deletionCancelOwnerOnly')}</p>
            )}
          </>
        ) : (
          <>
            <p className="adm-muted">
              {t('org.settings.deletionHelp', { days: props.deletion.graceDays })}
            </p>
            {props.deletion.blocker && (
              <div className="adm-alert adm-alert--warn">{blockerText(props.deletion.blocker)}</div>
            )}
            {props.isOwner ? (
              props.deletion.canRequest && (
                <AsyncForm
                  submitLabel={t('org.settings.deletionRequest')}
                  onSubmit={async (data) => {
                    await apiFetch(`${base}/deletion`, {
                      method: 'POST',
                      body: {
                        password: String(data.get('password')),
                        confirmName: String(data.get('confirmName')),
                      },
                    });
                    window.location.reload();
                  }}
                >
                  <Field label={t('org.settings.deletionConfirmName', { name: props.org.name })}>
                    <input className="adm-input" name="confirmName" autoComplete="off" required />
                  </Field>
                  <Field label={t('org.settings.password')}>
                    <input
                      className="adm-input"
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      required
                    />
                  </Field>
                </AsyncForm>
              )
            ) : (
              <p className="adm-muted">{t('org.settings.deletionRequestOwnerOnly')}</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
