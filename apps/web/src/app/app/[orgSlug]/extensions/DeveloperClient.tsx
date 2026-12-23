'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/Dialog';
import { AsyncForm, Field } from '@/components/Form';
import { SecretDialog } from '@/components/SecretDialog';
import { Row, Rows, SettingsSection } from '@/components/Settings';
import { useAction } from '@/components/useAction';
import { useData, Waiting } from '@/components/useData';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { ManifestRefusal } from '@/server/extensions/platform';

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
const VERSION_STATUS: Record<VersionStatus, { label: MessageKey; cls: string }> = {
  submitted: { label: 'extend.developer.versionStatus.submitted', cls: '' },
  approved: { label: 'extend.developer.versionStatus.approved', cls: 'adm-badge--ok' },
  rejected: { label: 'extend.developer.versionStatus.rejected', cls: 'adm-badge--danger' },
  suspended: { label: 'extend.developer.versionStatus.suspended', cls: 'adm-badge--danger' },
};

/** 入力欄の見本（名前と説明は表示言語で入れる） */
const sampleManifest = (name: string, description: string) => `{
  "manifestVersion": 1,
  "id": "example.business-calendar",
  "name": ${JSON.stringify(name)},
  "version": "1.0.0",
  "description": ${JSON.stringify(description)},
  "publisher": { "name": "Example", "url": "https://example.com" },
  "engine": "^1.0.0",
  "permissions": ["site.read", "pages.embed"],
  "webhook": { "url": "https://example.com/hooks", "events": ["site.published"] },
  "blocks": [
    { "id": "calendar", "name": ${JSON.stringify(name)}, "url": "https://example.com/blocks/calendar" }
  ]
}`;

/** manifest の問題（場所と理由）を一覧にする */
function manifestIssues(e: unknown): ManifestRefusal[] {
  if (e instanceof ApiError && (e.code === 'manifest_invalid' || e.code === 'incompatible_engine'))
    return (e.details as { issues?: ManifestRefusal[] } | null)?.issues ?? [];
  return [];
}

/** The manifest of a new extension or a new version. What is wrong with it is listed by place */
function ManifestForm({
  name,
  label,
  help,
  placeholder,
  submitLabel,
  secondary,
  onCancel,
  onSubmit,
}: {
  name: string;
  label: string;
  help?: string;
  placeholder?: string;
  submitLabel: string;
  secondary?: boolean;
  onCancel?: () => void;
  onSubmit: (manifest: string) => Promise<void>;
}) {
  const t = useT();
  const [manifest, setManifest] = useState('');
  const [issues, setIssues] = useState<ManifestRefusal[]>([]);
  return (
    <AsyncForm
      label={name}
      secondary={secondary}
      submitLabel={submitLabel}
      disabled={!manifest}
      onCancel={onCancel}
      onSubmit={async () => {
        setIssues([]);
        try {
          await onSubmit(manifest);
          setManifest('');
        } catch (e) {
          setIssues(manifestIssues(e));
          throw e;
        }
      }}
    >
      <Field label={label}>
        <textarea
          className="extension-manifest"
          name="manifest"
          value={manifest}
          placeholder={placeholder}
          onChange={(e) => setManifest(e.target.value)}
          spellCheck={false}
        />
        {help && <span className="adm-sub">{help}</span>}
      </Field>
      {issues.length > 0 && (
        <ul className="extension-issues" role="alert" aria-label={t('extend.developer.issues')}>
          {issues.map((i, n) => (
            <li key={n}>
              <code>{i.path || 'manifest'}</code>
              <span>{t(`extend.developer.problem.${i.code}`, i.params)}</span>
            </li>
          ))}
        </ul>
      )}
    </AsyncForm>
  );
}

function ExtensionSection({
  ext,
  base,
  reload,
  onSecret,
}: {
  ext: DevExtension;
  base: string;
  reload: () => Promise<void>;
  onSecret: (secret: string) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const confirm = useConfirm();
  const { run, message } = useAction({ reload });
  const [open, setOpen] = useState(false);
  const { sent, failed, waiting, skipped, recentErrors } = ext.deliveries;
  return (
    <SettingsSection
      list
      title={ext.name}
      testId={`dev-${ext.slug}`}
      aside={
        ext.status === 'delisted' ? (
          <span className="adm-badge adm-badge--warn">{t('extend.developer.card.delisted')}</span>
        ) : (
          // The catalog shows an extension from its first approved version on
          ext.versions.some((v) => v.status === 'approved') && (
            <span className="adm-badge">{t('extend.developer.card.listed')}</span>
          )
        )
      }
      help={
        <>
          <p>
            <code className="extension-id">{ext.slug}</code>
          </p>
          <p>{t('extend.developer.card.installs', { count: ext.installs })}</p>
        </>
      }
    >
      {confirm.element}
      {message}
      {ext.status === 'delisted' && ext.delistedReason && (
        <p>{t('extend.developer.card.reason', { reason: ext.delistedReason })}</p>
      )}
      <table
        className="adm-table adm-table--stack extension-versions-table"
        aria-label={t('extend.developer.card.versions', { name: ext.name })}
      >
        <thead>
          <tr>
            <th>{t('extend.developer.card.colVersion')}</th>
            <th>{t('extend.developer.card.colStatus')}</th>
            <th>{t('extend.developer.card.colPermissions')}</th>
          </tr>
        </thead>
        <tbody>
          {ext.versions.map((v) => {
            const s = VERSION_STATUS[v.status];
            const note = v.suspendedReason ?? v.reviewNote;
            return (
              <tr key={v.id} data-testid={`dev-version-${v.version}`}>
                <td>
                  {v.version}
                  <span className="adm-sub">
                    {t('extend.developer.card.submittedAt', { at: fmt.dateTime(v.submittedAt) })}
                  </span>
                </td>
                <td>
                  <span className={`adm-badge ${s.cls}`}>{t(s.label)}</span>
                  {note && <span className="adm-sub">{note}</span>}
                  {!v.compatible && (
                    <span className="adm-sub">
                      {t('extend.developer.card.incompatible', { engine: v.engine })}
                    </span>
                  )}
                </td>
                <td data-label={t('extend.developer.card.colPermissions')}>
                  <code className="extension-id">
                    {v.permissions.join(', ') || t('common.none')}
                  </code>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {sent + failed + waiting + skipped > 0 && (
        <div>
          <h3 className="adm-h3">{t('extend.developer.card.deliveries')}</h3>
          <p className="adm-meta" data-testid="dev-deliveries">
            <span>{t('extend.developer.card.delivered.sent', { count: sent })}</span>
            <span>{t('extend.developer.card.delivered.failed', { count: failed })}</span>
            <span>{t('extend.developer.card.delivered.waiting', { count: waiting })}</span>
            <span>{t('extend.developer.card.delivered.skipped', { count: skipped })}</span>
          </p>
          {recentErrors.length > 0 && (
            <details className="adm-fold">
              <summary>
                {t('extend.developer.card.recentErrors', { count: recentErrors.length })}
              </summary>
              <ul className="adm-plain extension-errors">
                {recentErrors.map((e, i) => (
                  <li key={i}>
                    {e.message}
                    <span className="adm-meta">
                      <span>{fmt.dateTime(e.at)}</span>
                      <code>{e.eventType}</code>
                      <code>{e.code}</code>
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {open ? (
        <ManifestForm
          secondary
          name={t('extend.developer.card.submitForm', { name: ext.name })}
          label={t('extend.developer.card.manifestLabel')}
          help={t('extend.developer.card.manifestHelp', { slug: ext.slug })}
          submitLabel={t('extend.developer.card.submit')}
          onCancel={() => setOpen(false)}
          onSubmit={async (manifest) => {
            const r = await apiFetch<{ version: Version }>(`${base}/${ext.id}/versions`, {
              body: { manifest },
            });
            setOpen(false);
            run(async () => t('extend.developer.card.submitted', { version: r.version.version }));
          }}
        />
      ) : (
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={() => setOpen(true)}>
            {t('extend.developer.card.submitNew')}
          </button>
          <button
            type="button"
            className="adm-btn adm-btn--ghost"
            onClick={() =>
              void confirm.ask({
                title: t('extend.developer.card.regenerateConfirm'),
                text: t('extend.developer.card.regenerateText'),
                action: t('extend.developer.card.regenerate'),
                danger: true,
                run: async () => {
                  const r = await apiFetch<{ secret: string }>(`${base}/${ext.id}/secret`, {
                    method: 'POST',
                  });
                  onSecret(r.secret);
                },
              })
            }
          >
            {t('extend.developer.card.regenerate')}
          </button>
        </div>
      )}
    </SettingsSection>
  );
}

export function DeveloperClient({ orgId, apiBase }: { orgId: string; apiBase: string }) {
  const t = useT();
  const base = `/api/v1/orgs/${orgId}/extensions`;
  const list = useData<{ extensions: DevExtension[] }>(base);
  const { run, message } = useAction({ reload: list.reload });
  const [secret, setSecret] = useState<{ secret: string; slug: string } | null>(null);
  if (!list.data) return <Waiting on={[list]} rows={4} tall />;
  return (
    <>
      {message}
      {secret && (
        <SecretDialog
          title={t('extend.developer.secret.title')}
          secret={secret.secret}
          testId="extension-secret"
          onClose={() => setSecret(null)}
        >
          {t('extend.developer.secret.use')}
          <span className="extension-token">
            <code>{apiBase}/token</code>
            <span>
              {t('extend.developer.secret.user')} <code>{secret.slug}</code>
            </span>
          </span>
        </SecretDialog>
      )}
      {list.data.extensions.map((ext) => (
        <ExtensionSection
          key={ext.id}
          ext={ext}
          base={base}
          reload={list.reload}
          onSecret={(s) => setSecret({ secret: s, slug: ext.slug })}
        />
      ))}
      <SettingsSection
        title={t('extend.developer.register.heading')}
        help={
          <p>
            {t('extend.developer.register.validateBefore')}
            <code>voxigon-ext validate manifest.json</code>
            {t('extend.developer.register.validateAfter')}
          </p>
        }
      >
        <ManifestForm
          name={t('extend.developer.register.region')}
          label={t('extend.developer.register.manifestLabel')}
          placeholder={sampleManifest(
            t('extend.developer.sampleName'),
            t('extend.developer.sampleDescription'),
          )}
          submitLabel={t('extend.developer.register.submit')}
          onSubmit={async (manifest) => {
            const r = await apiFetch<{
              extension: { id: string; slug: string; name: string };
              version: Version;
              secret: string;
            }>(base, { body: { manifest } });
            setSecret({ secret: r.secret, slug: r.extension.slug });
            run(async () =>
              t('extend.developer.register.registered', {
                name: r.extension.name,
                version: r.version.version,
              }),
            );
          }}
        />
        <Rows>
          <Row label={t('extend.developer.register.api')}>
            <code className="extension-id">{apiBase}</code>
          </Row>
        </Rows>
      </SettingsSection>
    </>
  );
}
