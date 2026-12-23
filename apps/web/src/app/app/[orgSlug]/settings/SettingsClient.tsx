'use client';

import { useEffect, useOptimistic, useState, type ReactNode } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { Row, Rows, SettingsSection } from '@/components/Settings';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useAction } from '@/components/useAction';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { apiFetch } from '@/lib/api-client';
import type { PlanFeatureDetails } from '@/server/billing/entitlements';
import { PLANS } from '@/server/billing/plans';

interface Org {
  id: string;
  name: string;
  slug: string;
  requirePublishApproval: boolean;
}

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

export function SettingsClient(props: {
  org: Org;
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
  const { org } = props;
  const base = `/api/v1/orgs/${org.id}`;
  return (
    <>
      <Details org={org} base={base} canManage={props.canManage} />
      <Approval
        org={org}
        base={base}
        canManage={props.canManage}
        readOnly={props.readOnly}
        missing={props.approvalsMissing}
      />
      {props.children}
      {props.canExport && <Exports base={base} initial={props.exports} />}
      <Deletion org={org} base={base} isOwner={props.isOwner} deletion={props.deletion} />
    </>
  );
}

function Details({ org, base, canManage }: { org: Org; base: string; canManage: boolean }) {
  const t = useT();
  const { run, message } = useAction();
  return (
    <SettingsSection title={t('org.settings.info')} help={t('org.settings.infoHelp')}>
      {message}
      {canManage ? (
        <AsyncForm
          secondary
          submitLabel={t('org.settings.save')}
          onSubmit={async (data) => {
            const slug = String(data.get('slug'));
            const r = await apiFetch<{ org: { slug: string } }>(base, {
              method: 'PATCH',
              body: { name: String(data.get('name')), slug },
            });
            // The address of this page has changed
            if (r.org.slug !== org.slug) window.location.assign(`/app/${r.org.slug}/settings`);
            else run(async () => t('org.settings.saved'));
          }}
        >
          <Field label={t('org.settings.name')}>
            <input name="name" defaultValue={org.name} required />
          </Field>
          <Field label={t('org.settings.slug')}>
            <span className="adm-affix">
              <span>/app/</span>
              <input name="slug" defaultValue={org.slug} required autoCapitalize="none" />
            </span>
          </Field>
        </AsyncForm>
      ) : (
        <Rows>
          <Row label={t('org.settings.name')}>{org.name}</Row>
          <Row label={t('org.settings.slug')}>/app/{org.slug}</Row>
        </Rows>
      )}
    </SettingsSection>
  );
}

function Approval({
  org,
  base,
  canManage,
  readOnly,
  missing,
}: {
  org: Org;
  base: string;
  canManage: boolean;
  readOnly: boolean;
  missing: PlanFeatureDetails | null;
}) {
  const t = useT();
  const upgrade = useUpgradePrompt(org.id);
  const { run, message } = useAction({ onError: upgrade.show });
  const [required, show] = useOptimistic(org.requirePublishApproval);
  return (
    <SettingsSection title={t('org.settings.approval')} help={t('org.settings.approvalHelp')}>
      {upgrade.element}
      {message}
      <div>
        <label className="adm-check">
          <input
            type="checkbox"
            data-testid="require-approval"
            checked={required}
            disabled={!canManage || readOnly}
            onChange={(e) => {
              const next = e.target.checked;
              run(async () => {
                show(next);
                await apiFetch(base, { method: 'PATCH', body: { requirePublishApproval: next } });
                return next ? t('org.settings.approvalOn') : t('org.settings.approvalOff');
              });
            }}
          />
          <span>{t('org.settings.approvalLabel')}</span>
        </label>
        <p className="adm-muted settings__under-check" data-testid="approval-separate">
          {t('org.settings.approvalSeparate')}
        </p>
      </div>
      {required && missing && (
        <p className="adm-muted">
          {t('org.settings.approvalKept', { plan: PLANS[missing.requiredPlan].name })}
        </p>
      )}
      <details className="adm-fold">
        <summary>{t('org.settings.approvalRules')}</summary>
        <ul className="settings__rules">
          <li>{t('org.settings.approvalRule.changed')}</li>
          <li>{t('org.settings.approvalRule.people')}</li>
          <li>{t('org.settings.approvalRule.restore')}</li>
        </ul>
      </details>
      {!canManage && <p className="adm-muted">{t('org.settings.approvalManagersOnly')}</p>}
    </SettingsSection>
  );
}

function Exports({ base, initial }: { base: string; initial: ExportView[] }) {
  const t = useT();
  const fmt = useFormat();
  const { run, pending, message } = useAction();
  const [exports, setExports] = useState(initial);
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

  return (
    <SettingsSection title={t('org.settings.export')} help={t('org.settings.exportHelp')}>
      {message}
      <p className="adm-muted">{t('org.settings.exportContents')}</p>
      <div>
        <button
          type="button"
          className="adm-btn"
          disabled={working || pending}
          onClick={() =>
            run(async () => {
              await apiFetch(`${base}/exports`, { method: 'POST', body: {} });
              const r = await apiFetch<{ exports: ExportView[] }>(`${base}/exports`);
              setExports(r.exports);
              return t('org.settings.exportQueued');
            })
          }
        >
          {working ? t('org.settings.exporting') : t('org.settings.exportStart')}
        </button>
      </div>
      {exports.length > 0 && (
        <table className="adm-table adm-table--stack" data-testid="exports">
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
                  {fmt.dateTime(x.createdAt)}
                  <span className="adm-sub">{x.requestedByName}</span>
                </td>
                <td>
                  <span
                    className={`adm-badge ${
                      x.status === 'succeeded'
                        ? 'adm-badge--ok'
                        : x.status === 'failed'
                          ? 'adm-badge--danger'
                          : ''
                    }`}
                  >
                    {t(`org.settings.exportStatus.${x.status}`)}
                  </span>
                  {x.error && <span className="adm-sub">{x.error.message}</span>}
                  {x.status === 'succeeded' && x.expiresAt && (
                    <span className="adm-sub">
                      {t('org.settings.exportUntil', { date: fmt.dateTime(x.expiresAt) })}
                    </span>
                  )}
                </td>
                <td>
                  {x.status === 'succeeded' &&
                    x.parts.map((p) => (
                      <a
                        key={p.index}
                        className="adm-link settings__part"
                        href={`${base}/exports/${x.id}/parts/${p.index}`}
                        download
                        data-testid="export-part"
                      >
                        {t('org.settings.exportPart', {
                          index: p.index,
                          total: x.parts.length,
                          size: fmt.bytes(p.bytes),
                        })}
                      </a>
                    ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </SettingsSection>
  );
}

function Deletion({
  org,
  base,
  isOwner,
  deletion,
}: {
  org: Org;
  base: string;
  isOwner: boolean;
  deletion: DeletionStatus;
}) {
  const t = useT();
  const fmt = useFormat();
  const { run, pending, message } = useAction();
  const dateTime = (iso: string | null) => (iso ? fmt.dateTime(iso, { style: 'long' }) : '');
  /** 削除を止めている理由を理由コードから表示する（知らないコードはサーバーの文言のまま） */
  const blockerText = (b: { code: string; message: string }) => {
    const key = `org.blockers.delete.${b.code}` as MessageKey;
    const text = t(key, { org: org.name });
    return text === key ? b.message : text;
  };
  if (deletion.scheduledFor)
    return (
      <SettingsSection title={t('org.settings.deletion')}>
        {message}
        <div role="alert" className="adm-alert adm-alert--error" data-testid="deletion-scheduled">
          {t('org.settings.deletionScheduled', {
            at: dateTime(deletion.scheduledFor),
            name: deletion.requestedByName ?? t('org.settings.deletionOwner'),
            requestedAt: dateTime(deletion.requestedAt),
          })}
        </div>
        {isOwner ? (
          <div>
            <button
              type="button"
              className="adm-btn"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  await apiFetch(`${base}/deletion`, { method: 'DELETE' });
                  return t('org.settings.deletionCanceled');
                })
              }
            >
              {t('org.settings.deletionCancel')}
            </button>
          </div>
        ) : (
          <p className="adm-muted">{t('org.settings.deletionCancelOwnerOnly')}</p>
        )}
      </SettingsSection>
    );
  return (
    <SettingsSection
      title={t('org.settings.deletion')}
      help={t('org.settings.deletionHelp', { days: deletion.graceDays })}
    >
      {message}
      {!isOwner ? (
        <p className="adm-muted">{t('org.settings.deletionRequestOwnerOnly')}</p>
      ) : deletion.blocker ? (
        <p>{blockerText(deletion.blocker)}</p>
      ) : (
        <p className="adm-muted">{t('org.settings.deletionEffects')}</p>
      )}
      {isOwner && deletion.canRequest && (
        <AsyncForm
          danger
          submitLabel={t('org.settings.deletionRequest')}
          onSubmit={async (data) => {
            await apiFetch(`${base}/deletion`, {
              method: 'POST',
              body: {
                password: String(data.get('password')),
                confirmName: String(data.get('confirmName')),
              },
            });
            // The section says then when it happens
            run(async () => null);
          }}
        >
          <Field label={t('org.settings.deletionConfirmName', { name: org.name })}>
            <input name="confirmName" autoComplete="off" required />
          </Field>
          <Field label={t('org.settings.password')}>
            <input name="password" type="password" autoComplete="current-password" required />
          </Field>
        </AsyncForm>
      )}
    </SettingsSection>
  );
}
