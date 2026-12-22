'use client';

import type { ExtensionPermission } from '@mirai/extension-sdk';
import { useCallback, useEffect, useState } from 'react';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey, Translate } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';
import {
  ExtensionSettingsFields,
  initialSettingValues,
  settingsForSubmit,
  type ExtensionSettingField,
  type ExtensionSettingValues,
} from '@/components/ExtensionSettingsFields';
import type { PlanFeatureDetails } from '@/server/billing/entitlements';
import { PLANS } from '@/server/billing/plans';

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

const EVENT_LABEL: Record<string, MessageKey> = {
  'site.published': 'extend.extensions.event.sitePublished',
  'form.submitted': 'extend.extensions.event.formSubmitted',
  'installation.created': 'extend.extensions.event.installationCreated',
  'installation.updated': 'extend.extensions.event.installationUpdated',
  'installation.enabled': 'extend.extensions.event.installationEnabled',
  'installation.disabled': 'extend.extensions.event.installationDisabled',
  'installation.deleted': 'extend.extensions.event.installationDeleted',
};
const DELIVERY_STATUS: Record<string, { label: MessageKey; cls: string }> = {
  pending: { label: 'extend.extensions.deliveryStatus.pending', cls: '' },
  sent: { label: 'extend.extensions.deliveryStatus.sent', cls: 'adm-badge--ok' },
  retrying: { label: 'extend.extensions.deliveryStatus.retrying', cls: 'adm-badge--warn' },
  failed: { label: 'extend.extensions.deliveryStatus.failed', cls: 'adm-badge--danger' },
  skipped: { label: 'extend.extensions.deliveryStatus.skipped', cls: '' },
};
const EFFECTIVE: Record<Installation['effective'], { label: MessageKey; cls: string }> = {
  active: { label: 'extend.extensions.effective.active', cls: 'adm-badge--ok' },
  disabled: { label: 'extend.extensions.effective.disabled', cls: 'adm-badge--warn' },
  suspended: { label: 'extend.extensions.effective.suspended', cls: 'adm-badge--danger' },
};
/**
 * 権限の名前と説明（導入する利用者が同意する内容）。SDK の権限が増えたら型の検査で気づけるよう、
 * 全ての権限を並べる。知らない権限はサーバーの文言をそのまま出す。
 */
const PERMISSION: Record<ExtensionPermission, { label: MessageKey; description: MessageKey }> = {
  'site.read': {
    label: 'extend.extensions.permission.siteRead.label',
    description: 'extend.extensions.permission.siteRead.description',
  },
  'facts.read': {
    label: 'extend.extensions.permission.factsRead.label',
    description: 'extend.extensions.permission.factsRead.description',
  },
  'facts.write': {
    label: 'extend.extensions.permission.factsWrite.label',
    description: 'extend.extensions.permission.factsWrite.description',
  },
  'forms.read': {
    label: 'extend.extensions.permission.formsRead.label',
    description: 'extend.extensions.permission.formsRead.description',
  },
  'analytics.read': {
    label: 'extend.extensions.permission.analyticsRead.label',
    description: 'extend.extensions.permission.analyticsRead.description',
  },
  'pages.embed': {
    label: 'extend.extensions.permission.pagesEmbed.label',
    description: 'extend.extensions.permission.pagesEmbed.description',
  },
  'pages.measure': {
    label: 'extend.extensions.permission.pagesMeasure.label',
    description: 'extend.extensions.permission.pagesMeasure.description',
  },
};
const permissionText = (t: Translate, p: Permission) => {
  const known = (PERMISSION as Record<string, (typeof PERMISSION)[ExtensionPermission]>)[p.key];
  return known
    ? { label: t(known.label), description: t(known.description) }
    : { label: p.label, description: p.description };
};

function PermissionList({
  permissions,
  added = [],
}: {
  permissions: Permission[];
  added?: string[];
}) {
  const t = useT();
  if (permissions.length === 0)
    return <p className="adm-muted">{t('extend.extensions.permissions.none')}</p>;
  return (
    <ul className="ext-admin__perms">
      {permissions.map((p) => {
        const text = permissionText(t, p);
        return (
          <li key={p.key}>
            <strong>{text.label}</strong>
            {added.includes(p.key) && (
              <span className="adm-badge adm-badge--warn">
                {t('extend.extensions.permissions.newlyRequested')}
              </span>
            )}
            <br />
            <small className="adm-muted">{text.description}</small>
          </li>
        );
      })}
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
  const t = useT();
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
        <p style={{ margin: '0 0 4px' }}>{t('extend.extensions.consent.grantIntro')}</p>
        <PermissionList permissions={permissions} added={added} />
      </div>
      {fields.length > 0 && (
        <fieldset className="adm-stack" style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="adm-h2" style={{ fontSize: 15 }}>
            {t('extend.extensions.consent.settings')}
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
        {t('extend.extensions.consent.agree')}
      </label>
      <div className="adm-row">
        <button className="adm-btn adm-btn--primary" type="submit" disabled={busy || !agreed}>
          {submitLabel}
        </button>
        <button className="adm-btn" type="button" onClick={onCancel} disabled={busy}>
          {t('extend.extensions.consent.cancel')}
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
  onUpdate,
  base,
  reload,
}: {
  inst: Installation;
  canManage: boolean;
  busy: boolean;
  act: (fn: () => Promise<string | null>) => Promise<boolean>;
  /** Before the consent to a new version: `start` opens it, unless the plan does not include updates */
  onUpdate: (start: () => void) => void;
  base: string;
  reload: () => Promise<void>;
}) {
  const t = useT();
  const format = useFormat();
  const fmt = (s: string) => format.dateTime(s, { style: 'short' });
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
      aria-label={t('extend.extensions.installation.region', { name: inst.extension.name })}
      data-testid={`installation-${inst.extension.slug}`}
    >
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h3 className="adm-h2" style={{ margin: 0 }}>
          {inst.extension.name}{' '}
          {inst.extension.official && (
            <span className="adm-badge">{t('extend.extensions.installation.official')}</span>
          )}{' '}
          <span className={`adm-badge ${status.cls}`} data-testid="installation-status">
            {t(status.label)}
          </span>
        </h3>
        <span className="adm-muted">
          {t('extend.extensions.installation.versionPrefix')}
          <span data-testid="installation-version">{inst.version.version}</span>
          {t('extend.extensions.installation.providedBy')}
          {inst.extension.publisher.name}
        </span>
      </div>
      {inst.effective === 'suspended' && (
        <div role="alert" className="adm-alert adm-alert--error">
          {inst.version.suspendedReason
            ? t('extend.extensions.installation.suspendedWithReason', {
                reason: inst.version.suspendedReason,
              })
            : t('extend.extensions.installation.suspended')}
          {older.length > 0 || inst.update
            ? t('extend.extensions.installation.switchToWorking')
            : ''}
        </div>
      )}
      {inst.extension.delisted && (
        <p className="adm-muted">{t('extend.extensions.installation.delisted')}</p>
      )}
      {inst.version.blocks.length > 0 && (
        <p className="adm-muted" style={{ margin: 0 }}>
          {t('extend.extensions.installation.blocks', {
            names: inst.version.blocks.map((b) => b.name).join(t('extend.shared.nameSeparator')),
          })}
        </p>
      )}
      <details>
        <summary>
          {t('extend.extensions.installation.granted', { count: inst.permissions.length })}
        </summary>
        <PermissionList permissions={inst.permissions} />
      </details>

      {inst.update && canManage && !changing && (
        <div
          className="adm-alert adm-alert--warn adm-row"
          style={{ justifyContent: 'space-between' }}
        >
          <span>
            {t('extend.extensions.installation.updateAvailable', {
              version: inst.update.version,
            })}
            {inst.update.added.length > 0 &&
              t('extend.extensions.installation.updateNeedsPermissions')}
          </span>
          <button
            className="adm-btn adm-btn--small"
            disabled={busy}
            onClick={() => onUpdate(() => setChanging(inst.update!.versionId))}
          >
            {t('extend.extensions.installation.reviewUpdate', { version: inst.update.version })}
          </button>
        </div>
      )}

      {target && (
        <ConsentPanel
          title={t('extend.extensions.installation.switchTitle', { version: target.version })}
          permissions={targetPermissions(target.permissions)}
          added={target.permissions.filter((p) => !inst.permissions.some((x) => x.key === p))}
          note={t('extend.extensions.installation.switchNote', {
            from: inst.version.version,
            to: target.version,
          })}
          fields={[]}
          initial={{}}
          submitLabel={t('extend.extensions.installation.switchTitle', {
            version: target.version,
          })}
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
                ? t('extend.extensions.installation.updated', {
                    version: r.installation.version,
                  })
                : t('extend.extensions.installation.rolledBack', {
                    version: r.installation.version,
                  });
            });
            return null;
          }}
        />
      )}

      {inst.settingFields.length > 0 && (
        <form
          className="adm-stack"
          aria-label={t('extend.extensions.installation.settingsForm', {
            name: inst.extension.name,
          })}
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
              return t('extend.extensions.installation.settingsSaved', {
                name: inst.extension.name,
              });
            });
          }}
        >
          <h4 className="adm-h2" style={{ fontSize: 15, margin: 0 }}>
            {t('extend.extensions.installation.settingsHeading')}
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
                {t('extend.extensions.installation.saveSettings')}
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
                  return t('extend.extensions.installation.disabled', {
                    name: inst.extension.name,
                  });
                })
              }
            >
              {t('extend.extensions.installation.disable')}
            </button>
          ) : (
            <button
              className="adm-btn"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await apiFetch(`${url}/status`, { method: 'PUT', body: { status: 'active' } });
                  await reload();
                  return t('extend.extensions.installation.enabled', {
                    name: inst.extension.name,
                  });
                })
              }
            >
              {t('extend.extensions.installation.enable')}
            </button>
          )}
          {older.length > 0 && !changing && (
            <>
              <label className="adm-row" style={{ gap: 4 }}>
                <span className="adm-muted">
                  {t('extend.extensions.installation.otherVersion')}
                </span>
                <select
                  className="adm-input"
                  style={{ width: 'auto', minHeight: 32 }}
                  value={pick}
                  aria-label={t('extend.extensions.installation.switchTarget', {
                    name: inst.extension.name,
                  })}
                  onChange={(e) => setPick(e.target.value)}
                >
                  <option value="">{t('extend.extensions.installation.choose')}</option>
                  {older.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.version}
                      {v.id === inst.previousVersionId
                        ? t('extend.extensions.installation.previousVersion')
                        : ''}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="adm-btn"
                disabled={busy || !pick}
                onClick={() => setChanging(pick)}
              >
                {t('extend.extensions.installation.rollback')}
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
                    t('extend.extensions.installation.deleteConfirm', {
                      name: inst.extension.name,
                    }),
                  )
                )
                  return null;
                await apiFetch(url, { method: 'DELETE' });
                await reload();
                return t('extend.extensions.installation.deleted', { name: inst.extension.name });
              })
            }
          >
            {t('common.delete')}
          </button>
        </div>
      )}

      <details open={inst.deliveries.some((d) => d.status === 'failed')}>
        <summary>{t('extend.extensions.deliveries.summary')}</summary>
        {inst.deliveries.length === 0 ? (
          <p className="adm-muted">{t('extend.extensions.deliveries.empty')}</p>
        ) : (
          <table
            className="adm-table ext-table"
            aria-label={t('extend.extensions.deliveries.table', { name: inst.extension.name })}
          >
            <thead>
              <tr>
                <th>{t('extend.extensions.deliveries.colDate')}</th>
                <th>{t('extend.extensions.deliveries.colEvent')}</th>
                <th>{t('extend.extensions.deliveries.colStatus')}</th>
                <th>{t('extend.extensions.deliveries.colAttempts')}</th>
                <th>{t('extend.extensions.deliveries.colDetails')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {inst.deliveries.map((d) => {
                const st = DELIVERY_STATUS[d.status];
                const s = st ? { label: t(st.label), cls: st.cls } : { label: d.status, cls: '' };
                const ev = EVENT_LABEL[d.eventType];
                return (
                  <tr key={d.id}>
                    <td data-label={t('extend.extensions.deliveries.colDate')}>
                      {fmt(d.createdAt)}
                    </td>
                    <td data-label={t('extend.extensions.deliveries.colEvent')}>
                      {ev ? t(ev) : d.eventType}
                    </td>
                    <td data-label={t('extend.extensions.deliveries.colStatus')}>
                      <span className={`adm-badge ${s.cls}`}>{s.label}</span>
                    </td>
                    <td data-label={t('extend.extensions.deliveries.colAttempts')}>{d.attempts}</td>
                    <td data-label={t('extend.extensions.deliveries.colDetails')}>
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
                              return t('extend.extensions.deliveries.retrying');
                            })
                          }
                        >
                          {t('extend.extensions.deliveries.retry')}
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
  missing,
}: {
  orgId: string;
  siteId: string;
  canManage: boolean;
  /** The plan does not include installing and updating. Said here instead of after the consent to the permissions */
  missing: PlanFeatureDetails | null;
}) {
  const t = useT();
  const upgrade = useUpgradePrompt(orgId);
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
    load().catch((e) =>
      setError(e instanceof ApiError ? e.message : t('extend.shared.loadFailed')),
    );
  }, [load, t]);

  const act = useCallback(
    async (fn: () => Promise<string | null>) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const msg = await fn();
        if (msg) setNotice(msg);
        return true;
      } catch (e) {
        if (!upgrade.show(e))
          setError(e instanceof ApiError ? e.message : t('extend.shared.failed'));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [t, upgrade.show],
  );

  const available = (catalog ?? []).filter((c) => !c.installationId);
  const entry = available.find((c) => c.extensionId === installing);

  return (
    <div className="adm-stack ext-admin">
      {upgrade.element}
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

      <section className="adm-stack" aria-label={t('extend.extensions.installed.region')}>
        <h2 className="adm-h2" style={{ margin: 0 }}>
          {t('extend.extensions.installed.heading')}
        </h2>
        {installations === null ? (
          <p className="adm-muted">{t('common.loading')}</p>
        ) : installations.length === 0 ? (
          <p className="adm-muted" data-testid="installations-empty">
            {t('extend.extensions.installed.empty')}
          </p>
        ) : (
          installations.map((inst) => (
            <InstallationCard
              key={inst.id}
              inst={inst}
              canManage={canManage}
              busy={busy}
              act={act}
              onUpdate={(start) => {
                if (!upgrade.show(missing)) start();
              }}
              base={base}
              reload={load}
            />
          ))
        )}
      </section>

      <section className="adm-stack" aria-label={t('extend.extensions.catalog.region')}>
        <h2 className="adm-h2" style={{ margin: 0 }}>
          {t('extend.extensions.catalog.heading')}
        </h2>
        <p className="adm-muted" style={{ margin: 0 }}>
          {t('extend.extensions.catalog.lead')}
        </p>
        {missing && (
          <div className="adm-row">
            <span>
              {t('extend.extensions.planNote', { plan: PLANS[missing.requiredPlan].name })}
            </span>
            <button
              type="button"
              className="adm-btn vx-upgrade__open"
              onClick={() => upgrade.show(missing)}
            >
              {t('upgrade.see')}
            </button>
          </div>
        )}
        {catalog === null ? (
          <p className="adm-muted">{t('common.loading')}</p>
        ) : available.length === 0 ? (
          <p className="adm-muted">{t('extend.extensions.catalog.empty')}</p>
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
                    {c.name}{' '}
                    {c.official && (
                      <span className="adm-badge">
                        {t('extend.extensions.installation.official')}
                      </span>
                    )}
                  </strong>
                  <span className="adm-muted">
                    {t('extend.extensions.installation.versionPrefix')}
                    {c.latest.version}
                    {t('extend.extensions.installation.providedBy')}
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
                  {t('extend.extensions.permissions.summary', {
                    list:
                      c.permissions
                        .map((p) => permissionText(t, p).label)
                        .join(t('extend.shared.nameSeparator')) || t('common.none'),
                  })}
                  {c.privacyPolicyUrl && (
                    <>
                      {t('extend.shared.dotSeparator')}
                      <a href={c.privacyPolicyUrl} target="_blank" rel="noopener noreferrer">
                        {t('extend.extensions.catalog.privacyPolicy')}
                      </a>
                    </>
                  )}
                  {c.supportUrl && (
                    <>
                      {t('extend.shared.dotSeparator')}
                      <a href={c.supportUrl} target="_blank" rel="noopener noreferrer">
                        {t('extend.extensions.catalog.support')}
                      </a>
                    </>
                  )}
                </small>
                {canManage && installing !== c.extensionId && (
                  <div>
                    <button
                      className="adm-btn adm-btn--small"
                      disabled={busy}
                      onClick={() => {
                        if (!upgrade.show(missing)) setInstalling(c.extensionId);
                      }}
                    >
                      {t('extend.extensions.catalog.install', { name: c.name })}
                    </button>
                  </div>
                )}
                {entry && entry.extensionId === c.extensionId && (
                  <ConsentPanel
                    title={t('extend.extensions.catalog.installTitle', { name: c.name })}
                    permissions={c.permissions}
                    fields={c.settings}
                    initial={initialSettingValues(c.settings)}
                    submitLabel={t('extend.extensions.catalog.agreeAndInstall')}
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
                          return t('extend.extensions.catalog.installed', {
                            name: c.name,
                            version: r.installation.version,
                          });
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
