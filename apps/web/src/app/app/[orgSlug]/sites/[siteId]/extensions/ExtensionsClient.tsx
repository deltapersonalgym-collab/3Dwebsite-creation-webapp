'use client';

import type { ExtensionPermission } from '@voxigon/extension-sdk';
import { useId, useState } from 'react';
import { Dialog, useConfirm } from '@/components/Dialog';
import {
  ExtensionSettingsFields,
  ExtensionSettingsList,
  initialSettingValues,
  settingsForSubmit,
  type ExtensionSettingField,
  type ExtensionSettingValues,
} from '@/components/ExtensionSettingsFields';
import { AsyncForm } from '@/components/Form';
import { SettingsSection } from '@/components/Settings';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useAction } from '@/components/useAction';
import { useData, Waiting } from '@/components/useData';
import { useFormat, useLocale, useT } from '@/i18n/client';
import type { UiLocale } from '@/i18n/locales';
import { OFFICIAL_TEXTS } from '@/i18n/official-extensions';
import type { MessageKey, Translate } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { PlanFeatureDetails } from '@/server/billing/entitlements';
import { PLANS } from '@/server/billing/plans';
import type { SettingIssue } from '@/server/services/extensions';
import { Ties } from '../Ties';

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
  lastError: { code: string; message: string; httpStatus?: number; answer?: string } | null;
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

/** What is wrong with the settings, by field */
function fieldErrors(
  t: Translate,
  e: unknown,
  fields: ExtensionSettingField[],
): Record<string, string> {
  if (!(e instanceof ApiError) || e.code !== 'settings_invalid') return {};
  const issues = (e.details as { fields?: Record<string, SettingIssue> } | null)?.fields ?? {};
  return Object.fromEntries(
    Object.entries(issues).map(([key, issue]) => [
      key,
      t(`extend.settingsFields.problem.${issue.code}`, {
        label: fields.find((f) => f.key === key)?.label ?? key,
        ...('limit' in issue && { limit: issue.limit }),
      }),
    ]),
  );
}

/** Why an event has not arrived, by the code of the worker */
const REASON: Record<string, MessageKey> = {
  webhook_url_invalid: 'content.forms.reason.webhook_url_invalid',
  webhook_private: 'content.forms.reason.webhook_private',
  webhook_timeout: 'content.forms.reason.webhook_timeout',
  webhook_network: 'content.forms.reason.webhook_network',
  extension_missing: 'extend.extensions.deliveryReason.extension_missing',
  uninstalled: 'extend.extensions.deliveryReason.uninstalled',
  version_suspended: 'extend.extensions.deliveryReason.version_suspended',
  disabled: 'extend.extensions.deliveryReason.disabled',
  site_archived: 'extend.extensions.deliveryReason.site_archived',
  permission_revoked: 'extend.extensions.deliveryReason.permission_revoked',
  subject_missing: 'extend.extensions.deliveryReason.subject_missing',
  not_applicable: 'extend.extensions.deliveryReason.not_applicable',
  no_webhook: 'extend.extensions.deliveryReason.no_webhook',
  no_secret: 'extend.extensions.deliveryReason.no_secret',
};
function deliveryReason(t: Translate, e: NonNullable<Delivery['lastError']>): string {
  if (e.code === 'http_error')
    return t('content.forms.reason.webhook_http', { status: String(e.httpStatus ?? '') });
  return Object.hasOwn(REASON, e.code) ? t(REASON[e.code]!) : e.message;
}

type OwnText = {
  name: string;
  description: string;
  fields: Record<string, { label: string; help?: string } | undefined>;
};
/** The extensions of the platform speak the language of the person. All others have the texts of their makers */
const ownText = (locale: UiLocale, e: { slug: string; official: boolean }) =>
  e.official ? (OFFICIAL_TEXTS[locale] as Record<string, OwnText | undefined>)[e.slug] : undefined;
const withText = (fields: ExtensionSettingField[], text: OwnText) =>
  fields.map((f) => ({ ...f, ...text.fields[f.key] }));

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
    <ul className="extension-permissions">
      {permissions.map((p) => {
        const text = permissionText(t, p);
        return (
          <li key={p.key}>
            {text.label}
            {added.includes(p.key) && (
              <span className="adm-badge adm-badge--warn">
                {t('extend.extensions.permissions.newlyRequested')}
              </span>
            )}
            <span className="adm-sub">{text.description}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Who made it. "Official" comes from the platform: a publisher can write anything into its name */
function Maker({ publisher, official }: { publisher: Publisher; official: boolean }) {
  const t = useT();
  if (official) return <span>{t('extend.extensions.installation.official')}</span>;
  if (!publisher.url) return <span data-user-content="">{publisher.name}</span>;
  return (
    <a href={publisher.url} target="_blank" rel="noopener noreferrer" data-user-content="">
      {publisher.name}
    </a>
  );
}

/** Installing or changing the version: only after the person has agreed to the permissions */
function ConsentDialog({
  title,
  permissions,
  added,
  note,
  fields = [],
  submitLabel,
  onSubmit,
  onError,
  onClose,
}: {
  title: string;
  permissions: Permission[];
  added?: string[];
  note?: string;
  fields?: ExtensionSettingField[];
  submitLabel: string;
  onSubmit: (settings: ExtensionSettingValues) => Promise<void>;
  onError: (e: unknown) => boolean;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const [values, setValues] = useState(() => initialSettingValues(fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [agreed, setAgreed] = useState(false);
  return (
    <Dialog title={title} onClose={onClose}>
      <AsyncForm
        submitLabel={submitLabel}
        disabled={!agreed}
        onCancel={onClose}
        onError={onError}
        onSubmit={async () => {
          setErrors({});
          try {
            await onSubmit(settingsForSubmit(fields, values));
          } catch (e) {
            setErrors(fieldErrors(t, e, fields));
            throw e;
          }
        }}
      >
        {note && <p className="adm-muted">{note}</p>}
        <div>
          <h3 className="adm-h3">{t('extend.extensions.consent.grantIntro')}</h3>
          <PermissionList permissions={permissions} added={added} />
        </div>
        {fields.length > 0 && (
          <ExtensionSettingsFields
            fields={fields}
            values={values}
            onChange={setValues}
            errors={errors}
            idPrefix={id}
          />
        )}
        <label className="adm-check">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>{t('extend.extensions.consent.agree')}</span>
        </label>
      </AsyncForm>
    </Dialog>
  );
}

function InstallationSettings({
  inst,
  canManage,
  url,
  onSaved,
}: {
  inst: Installation;
  canManage: boolean;
  url: string;
  onSaved: () => void;
}) {
  const t = useT();
  const id = useId();
  const [values, setValues] = useState(() =>
    initialSettingValues(inst.settingFields, inst.settings),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (!canManage) return <ExtensionSettingsList fields={inst.settingFields} values={values} />;
  return (
    <AsyncForm
      secondary
      submitLabel={t('extend.extensions.installation.saveSettings')}
      onSubmit={async () => {
        setErrors({});
        try {
          await apiFetch(`${url}/settings`, {
            method: 'PUT',
            body: { settings: settingsForSubmit(inst.settingFields, values) },
          });
        } catch (e) {
          setErrors(fieldErrors(t, e, inst.settingFields));
          throw e;
        }
        onSaved();
      }}
    >
      <ExtensionSettingsFields
        fields={inst.settingFields}
        values={values}
        onChange={setValues}
        errors={errors}
        idPrefix={id}
      />
    </AsyncForm>
  );
}

function InstallationSection({
  orgId,
  inst,
  canManage,
  base,
  missing,
  reload,
  onDeleted,
}: {
  orgId: string;
  inst: Installation;
  canManage: boolean;
  base: string;
  /** The plan does not include updates: said before the consent to a new version */
  missing: PlanFeatureDetails | null;
  reload: () => Promise<void>;
  onDeleted: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const upgrade = useUpgradePrompt(orgId);
  const confirm = useConfirm();
  const { run, pending, message } = useAction({ reload, onError: upgrade.show });
  const [changing, setChanging] = useState<string | null>(null);
  const [pick, setPick] = useState('');

  const { name } = inst.extension;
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
  const setStatus = (to: Installation['status'], done: string) =>
    run(async () => {
      await apiFetch(`${url}/status`, { method: 'PUT', body: { status: to } });
      return done;
    });

  return (
    <SettingsSection
      title={name}
      testId={`installation-${inst.extension.slug}`}
      aside={
        <span className={`adm-badge ${status.cls}`} data-testid="installation-status">
          {t(status.label)}
        </span>
      }
      help={
        <p className="adm-meta">
          <span>
            {t('extend.extensions.installation.versionPrefix')}
            <span data-testid="installation-version">{inst.version.version}</span>
          </span>
          <Maker publisher={inst.extension.publisher} official={inst.extension.official} />
        </p>
      }
    >
      {upgrade.element}
      {confirm.element}
      {message}
      {inst.effective === 'suspended' && (
        <div role="alert" className="adm-alert adm-alert--error">
          {inst.version.suspendedReason
            ? t('extend.extensions.installation.suspendedWithReason', {
                reason: inst.version.suspendedReason,
              })
            : t('extend.extensions.installation.suspended')}
          {(older.length > 0 || inst.update) && t('extend.extensions.installation.switchToWorking')}
        </div>
      )}
      {inst.extension.delisted && (
        <p className="adm-muted">{t('extend.extensions.installation.delisted')}</p>
      )}
      {inst.update && canManage && (
        <div className="adm-alert extension-update">
          <span>
            {t('extend.extensions.installation.updateAvailable', { version: inst.update.version })}
            {inst.update.added.length > 0 &&
              t('extend.extensions.installation.updateNeedsPermissions')}
          </span>
          <button
            type="button"
            className="adm-btn adm-btn--small"
            onClick={() => {
              if (!upgrade.show(missing)) setChanging(inst.update!.versionId);
            }}
          >
            {t('extend.extensions.installation.reviewUpdate', { version: inst.update.version })}
          </button>
        </div>
      )}
      {inst.version.blocks.length > 0 && (
        <p className="adm-muted">
          {t('extend.extensions.installation.blocks', {
            names: inst.version.blocks.map((b) => b.name).join(t('extend.shared.nameSeparator')),
          })}
        </p>
      )}
      {inst.settingFields.length > 0 && (
        <InstallationSettings
          // What is half typed stays until other settings have been saved
          key={JSON.stringify(inst.settings)}
          inst={inst}
          canManage={canManage}
          url={url}
          onSaved={() =>
            run(async () => t('extend.extensions.installation.settingsSaved', { name }))
          }
        />
      )}

      <details className="adm-fold">
        <summary>
          {t('extend.extensions.installation.granted', { count: inst.permissions.length })}
        </summary>
        <PermissionList permissions={inst.permissions} />
      </details>
      <details className="adm-fold" open={inst.deliveries.some((d) => d.status === 'failed')}>
        <summary>{t('extend.extensions.deliveries.summary')}</summary>
        {inst.deliveries.length === 0 ? (
          <p className="adm-muted">{t('extend.extensions.deliveries.empty')}</p>
        ) : (
          <table
            className="adm-table adm-table--stack"
            aria-label={t('extend.extensions.deliveries.table', { name })}
          >
            <thead>
              <tr>
                <th>{t('extend.extensions.deliveries.colEvent')}</th>
                <th>{t('extend.extensions.deliveries.colStatus')}</th>
                <th>
                  <span className="vx-visually-hidden">
                    {t('extend.extensions.deliveries.colAction')}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {inst.deliveries.map((d) => {
                const st = DELIVERY_STATUS[d.status];
                const ev = EVENT_LABEL[d.eventType];
                return (
                  <tr key={d.id}>
                    <td className="adm-nowrap">
                      {ev ? t(ev) : d.eventType}
                      <span className="adm-sub">{fmt.dateTime(d.createdAt)}</span>
                    </td>
                    <td>
                      <span className={`adm-badge ${st?.cls ?? ''}`}>
                        {st ? t(st.label) : d.status}
                      </span>
                      {d.attempts > 1 && (
                        <span className="adm-muted extension-attempts">
                          {t('extend.extensions.deliveries.attempts', { count: d.attempts })}
                        </span>
                      )}
                      {d.lastError && (
                        <span className="adm-sub">{deliveryReason(t, d.lastError)}</span>
                      )}
                      {d.lastError?.answer && (
                        <span className="adm-sub extension-answer">{d.lastError.answer}</span>
                      )}
                    </td>
                    <td className="adm-table__actions">
                      {d.canRetry && canManage && (
                        <button
                          type="button"
                          className="adm-btn adm-btn--small"
                          disabled={pending}
                          onClick={() =>
                            run(async () => {
                              await apiFetch(`${base}/extension-deliveries/${d.id}/retry`, {
                                method: 'POST',
                              });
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

      {canManage && (
        <div className="adm-actions">
          {inst.status === 'active' ? (
            <button
              type="button"
              className="adm-btn"
              disabled={pending}
              onClick={() =>
                setStatus('disabled', t('extend.extensions.installation.disabled', { name }))
              }
            >
              {t('extend.extensions.installation.disable')}
            </button>
          ) : (
            <button
              type="button"
              className="adm-btn"
              disabled={pending}
              onClick={() =>
                setStatus('active', t('extend.extensions.installation.enabled', { name }))
              }
            >
              {t('extend.extensions.installation.enable')}
            </button>
          )}
          {older.length > 0 && (
            <span className="extension-versions">
              <select
                className="adm-input"
                value={pick}
                aria-label={t('extend.extensions.installation.switchTarget', { name })}
                onChange={(e) => setPick(e.target.value)}
              >
                <option value="">{t('extend.extensions.installation.otherVersion')}</option>
                {older.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.version}
                    {v.id === inst.previousVersionId
                      ? t('extend.extensions.installation.previousVersion')
                      : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="adm-btn"
                disabled={!pick}
                onClick={() => setChanging(pick)}
              >
                {t('extend.extensions.installation.rollback')}
              </button>
            </span>
          )}
          <button
            type="button"
            className="adm-btn adm-btn--ghost adm-btn--danger"
            onClick={() =>
              void confirm
                .ask({
                  title: t('extend.extensions.installation.deleteConfirm', { name }),
                  text: t('extend.extensions.installation.deleteText'),
                  action: t('common.delete'),
                  danger: true,
                  run: () => apiFetch(url, { method: 'DELETE' }),
                })
                .then((yes) => {
                  if (yes) onDeleted();
                })
            }
          >
            {t('common.delete')}
          </button>
        </div>
      )}

      {target && (
        <ConsentDialog
          title={t('extend.extensions.installation.switchTitle', { version: target.version })}
          permissions={targetPermissions(target.permissions)}
          added={target.permissions.filter((p) => !inst.permissions.some((x) => x.key === p))}
          note={t('extend.extensions.installation.switchNote', {
            from: inst.version.version,
            to: target.version,
          })}
          submitLabel={t('extend.extensions.installation.switchTitle', {
            version: target.version,
          })}
          onClose={() => setChanging(null)}
          onError={upgrade.show}
          onSubmit={async () => {
            const r = await apiFetch<{
              installation: { version: string; direction: 'update' | 'rollback' };
            }>(`${url}/version`, {
              method: 'PUT',
              body: { versionId: target.id, acceptedPermissions: target.permissions },
            });
            setChanging(null);
            setPick('');
            const { version, direction } = r.installation;
            run(async () =>
              direction === 'update'
                ? t('extend.extensions.installation.updated', { version })
                : t('extend.extensions.installation.rolledBack', { version }),
            );
          }}
        />
      )}
    </SettingsSection>
  );
}

/** The extensions of an archived site. They hear nothing more about it, but can still ask */
export function ExtensionTies({
  base,
  installations,
  canManage,
}: {
  base: string;
  installations: (Pick<Installation['extension'], 'slug' | 'name' | 'official'> & {
    id: string;
    version: string;
    effective: Installation['effective'];
  })[];
  canManage: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  return (
    <Ties
      title={t('extend.extensions.installed.region')}
      note={t('sites.archived.extensions')}
      mayCut={canManage}
      ties={installations.map((i) => {
        const name = ownText(locale, i)?.name ?? i.name;
        return {
          id: i.id,
          name,
          about: [
            t('extend.extensions.installation.versionPrefix') + i.version,
            t(EFFECTIVE[i.effective].label),
          ],
          question: {
            title: t('extend.extensions.installation.deleteConfirm', { name }),
            text: t('extend.extensions.installation.deleteText'),
            action: t('common.delete'),
          },
          cut: async () => {
            await apiFetch(`${base}/extensions/${i.id}`, { method: 'DELETE' });
            return t('extend.extensions.installation.deleted', { name });
          },
        };
      })}
    />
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
  const locale = useLocale();
  const upgrade = useUpgradePrompt(orgId);
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const installed = useData<{ installations: Installation[] }>(`${base}/extensions`);
  const catalog = useData<{ extensions: CatalogEntry[] }>(`${base}/extensions/catalog`);
  const reload = async () => {
    await Promise.all([installed.reload(), catalog.reload()]);
  };
  const { run, message } = useAction({ reload });
  const [installing, setInstalling] = useState<string | null>(null);

  if (!installed.data || !catalog.data) return <Waiting on={[installed, catalog]} rows={4} tall />;
  const installations = installed.data.installations.map((i) => {
    const text = ownText(locale, i.extension);
    if (!text) return i;
    return {
      ...i,
      extension: { ...i.extension, name: text.name },
      settingFields: withText(i.settingFields, text),
    };
  });
  const available = catalog.data.extensions
    .filter((c) => !c.installationId)
    .map((c) => {
      const text = ownText(locale, c);
      if (!text) return c;
      const { name, description } = text;
      return { ...c, name, description, settings: withText(c.settings, text) };
    });
  const entry = available.find((c) => c.extensionId === installing);

  return (
    <>
      {upgrade.element}
      {message}
      <div role="region" aria-label={t('extend.extensions.installed.region')}>
        {installations.length === 0 ? (
          <p data-testid="installations-empty">{t('extend.extensions.installed.empty')}</p>
        ) : (
          installations.map((inst) => (
            <InstallationSection
              key={inst.id}
              orgId={orgId}
              inst={inst}
              canManage={canManage}
              base={base}
              missing={missing}
              reload={reload}
              onDeleted={() =>
                run(async () =>
                  t('extend.extensions.installation.deleted', { name: inst.extension.name }),
                )
              }
            />
          ))
        )}
      </div>

      <section className="extension-catalog" aria-label={t('extend.extensions.catalog.region')}>
        <h2 className="adm-h2">{t('extend.extensions.catalog.heading')}</h2>
        <p className="adm-muted">{t('extend.extensions.catalog.lead')}</p>
        {missing && (
          <div className="adm-alert extension-update">
            <span>
              {t('extend.extensions.planNote', { plan: PLANS[missing.requiredPlan].name })}
            </span>
            <button
              type="button"
              className="adm-btn adm-btn--small"
              onClick={() => upgrade.show(missing)}
            >
              {t('upgrade.see')}
            </button>
          </div>
        )}
        {available.length === 0 ? (
          <p className="adm-empty">{t('extend.extensions.catalog.empty')}</p>
        ) : (
          <ul className="adm-items">
            {available.map((c) => (
              <li key={c.extensionId} data-testid={`catalog-${c.slug}`}>
                <div>
                  {/* The words of another maker stay in the language they were written in */}
                  <strong data-user-content={c.official ? undefined : ''}>{c.name}</strong>
                  <p data-user-content={c.official ? undefined : ''}>{c.description}</p>
                  <p className="adm-meta">
                    <Maker publisher={c.publisher} official={c.official} />
                    <span>
                      {t('extend.extensions.installation.versionPrefix')}
                      {c.latest.version}
                    </span>
                    {c.privacyPolicyUrl && (
                      <a href={c.privacyPolicyUrl} target="_blank" rel="noopener noreferrer">
                        {t('extend.extensions.catalog.privacyPolicy')}
                      </a>
                    )}
                    {c.supportUrl && (
                      <a href={c.supportUrl} target="_blank" rel="noopener noreferrer">
                        {t('extend.extensions.catalog.support')}
                      </a>
                    )}
                  </p>
                  <p className="adm-meta">
                    {t('extend.extensions.permissions.summary', {
                      list:
                        c.permissions
                          .map((p) => permissionText(t, p).label)
                          .join(t('extend.shared.nameSeparator')) || t('common.none'),
                    })}
                  </p>
                </div>
                {canManage && (
                  <button
                    type="button"
                    className="adm-btn adm-btn--small"
                    aria-label={t('extend.extensions.catalog.installName', { name: c.name })}
                    onClick={() => {
                      if (!upgrade.show(missing)) setInstalling(c.extensionId);
                    }}
                  >
                    {t('extend.extensions.catalog.install')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {entry && (
        <ConsentDialog
          title={t('extend.extensions.catalog.installTitle', { name: entry.name })}
          permissions={entry.permissions}
          fields={entry.settings}
          submitLabel={t('extend.extensions.catalog.agreeAndInstall')}
          onClose={() => setInstalling(null)}
          onError={upgrade.show}
          onSubmit={async (settings) => {
            const r = await apiFetch<{ installation: { version: string } }>(`${base}/extensions`, {
              body: {
                extensionId: entry.extensionId,
                versionId: entry.latest.id,
                acceptedPermissions: entry.permissions.map((p) => p.key),
                settings,
              },
            });
            setInstalling(null);
            run(async () =>
              t('extend.extensions.catalog.installed', {
                name: entry.name,
                version: r.installation.version,
              }),
            );
          }}
        />
      )}
    </>
  );
}
