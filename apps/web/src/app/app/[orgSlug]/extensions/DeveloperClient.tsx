'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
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

export const VERSION_STATUS: Record<VersionStatus, { label: MessageKey; cls: string }> = {
  submitted: { label: 'extend.developer.versionStatus.submitted', cls: 'adm-badge--warn' },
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
function manifestIssues(e: unknown): Issue[] {
  if (e instanceof ApiError && (e.code === 'manifest_invalid' || e.code === 'incompatible_engine'))
    return (e.details as { issues?: Issue[] } | null)?.issues ?? [];
  return [];
}

function IssueList({ issues }: { issues: Issue[] }) {
  const t = useT();
  if (issues.length === 0) return null;
  return (
    <ul className="ext-dev__issues" role="alert" aria-label={t('extend.developer.issues')}>
      {issues.map((i, n) => (
        <li key={n}>
          <code>{i.path}</code>
          {t('extend.developer.issueSeparator')}
          {i.message}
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
  const t = useT();
  return (
    <div className="adm-alert adm-alert--warn" data-testid="extension-secret">
      <strong>{t('extend.developer.secret.title')}</strong>
      <p>
        {t('extend.developer.secret.before', { apiBase })}
        <code>{slug}</code>
        {t('extend.developer.secret.after')}
      </p>
      <code className="ext-dev__secret">{secret}</code>
      <div>
        <button className="adm-btn adm-btn--small" onClick={onClose}>
          {t('extend.developer.secret.close')}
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
  const t = useT();
  const format = useFormat();
  const fmt = (s: string) => format.dateTime(s, { style: 'short' });
  const [manifest, setManifest] = useState('');
  const [issues, setIssues] = useState<Issue[]>([]);
  const [open, setOpen] = useState(false);
  return (
    <article
      className="adm-card adm-stack"
      aria-label={t('extend.developer.card.region', { name: ext.name })}
      data-testid={`dev-${ext.slug}`}
    >
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <h2 className="adm-h2" style={{ margin: 0 }}>
          {ext.name} <code className="adm-muted">{ext.slug}</code>
        </h2>
        <span>
          {ext.status === 'listed' ? (
            <span className="adm-badge">{t('extend.developer.card.listed')}</span>
          ) : (
            <span className="adm-badge adm-badge--warn">{t('extend.developer.card.delisted')}</span>
          )}{' '}
          <span className="adm-muted">
            {t('extend.developer.card.installs', { count: ext.installs })}
          </span>
        </span>
      </div>
      {ext.status === 'delisted' && ext.delistedReason && (
        <p className="adm-muted">
          {t('extend.developer.card.reason', { reason: ext.delistedReason })}
        </p>
      )}
      <table
        className="adm-table ext-table"
        aria-label={t('extend.developer.card.versions', { name: ext.name })}
      >
        <thead>
          <tr>
            <th>{t('extend.developer.card.colVersion')}</th>
            <th>{t('extend.developer.card.colStatus')}</th>
            <th>{t('extend.developer.card.colSubmitted')}</th>
            <th>{t('extend.developer.card.colPermissions')}</th>
            <th>{t('extend.developer.card.colOperator')}</th>
          </tr>
        </thead>
        <tbody>
          {ext.versions.map((v) => {
            const s = VERSION_STATUS[v.status];
            return (
              <tr key={v.id} data-testid={`dev-version-${v.version}`}>
                <td data-label={t('extend.developer.card.colVersion')}>
                  {v.version}
                  {!v.compatible && (
                    <>
                      <br />
                      <small className="adm-muted">
                        {t('extend.developer.card.incompatible', { engine: v.engine })}
                      </small>
                    </>
                  )}
                </td>
                <td data-label={t('extend.developer.card.colStatus')}>
                  <span className={`adm-badge ${s.cls}`}>{t(s.label)}</span>
                </td>
                <td data-label={t('extend.developer.card.colSubmitted')}>{fmt(v.submittedAt)}</td>
                <td data-label={t('extend.developer.card.colPermissions')}>
                  <small>{v.permissions.join(', ') || t('common.none')}</small>
                </td>
                <td data-label={t('extend.developer.card.colOperator')}>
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
        {t('extend.developer.card.deliveries', {
          sent: ext.deliveries.sent,
          failed: ext.deliveries.failed,
          waiting: ext.deliveries.waiting,
          skipped: ext.deliveries.skipped,
        })}
      </p>
      {ext.deliveries.recentErrors.length > 0 && (
        <details>
          <summary>
            {t('extend.developer.card.recentErrors', {
              count: ext.deliveries.recentErrors.length,
            })}
          </summary>
          <ul className="ext-dev__issues">
            {ext.deliveries.recentErrors.map((e, i) => (
              <li key={i}>
                {t('extend.developer.card.recentError', {
                  at: fmt(e.at),
                  event: e.eventType,
                  message: e.message,
                  code: e.code,
                })}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="adm-row">
        <button className="adm-btn adm-btn--small" disabled={busy} onClick={() => setOpen(!open)}>
          {open ? t('extend.developer.card.cancelSubmit') : t('extend.developer.card.submitNew')}
        </button>
        <button
          className="adm-btn adm-btn--small"
          disabled={busy}
          onClick={() =>
            act(async () => {
              if (!confirm(t('extend.developer.card.regenerateConfirm'))) return null;
              const r = await apiFetch<{ secret: string }>(`${base}/${ext.id}/secret`, {
                method: 'POST',
              });
              onSecret(r.secret, ext.slug);
              return t('extend.developer.card.regenerated');
            })
          }
        >
          {t('extend.developer.card.regenerate')}
        </button>
      </div>
      {open && (
        <form
          className="adm-stack"
          aria-label={t('extend.developer.card.submitForm', { name: ext.name })}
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
                return t('extend.developer.card.submitted', { version: r.version.version });
              } catch (err) {
                setIssues(manifestIssues(err));
                throw err;
              }
            });
          }}
        >
          <label className="adm-field">
            <span>{t('extend.developer.card.manifestLabel', { slug: ext.slug })}</span>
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
              {t('extend.developer.card.submit')}
            </button>
          </div>
        </form>
      )}
    </article>
  );
}

export function DeveloperClient({ orgId, apiBase }: { orgId: string; apiBase: string }) {
  const t = useT();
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
        setError(e instanceof ApiError ? e.message : t('extend.shared.failed'));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [t],
  );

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

      <section className="adm-card adm-stack" aria-label={t('extend.developer.register.region')}>
        <h2 className="adm-h2" style={{ margin: 0 }}>
          {t('extend.developer.register.heading')}
        </h2>
        <p className="adm-muted" style={{ margin: 0 }}>
          {t('extend.developer.register.validateBefore')}
          <code>mirai-ext validate manifest.json</code>
          {t('extend.developer.register.validateAfter')}
          <code>{apiBase}</code>
        </p>
        <form
          className="adm-stack"
          aria-label={t('extend.developer.register.region')}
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
                return t('extend.developer.register.registered', {
                  name: r.extension.name,
                  version: r.version.version,
                });
              } catch (err) {
                setIssues(manifestIssues(err));
                throw err;
              }
            });
          }}
        >
          <label className="adm-field">
            <span>{t('extend.developer.register.manifestLabel')}</span>
            <textarea
              name="manifest"
              value={manifest}
              placeholder={sampleManifest(
                t('extend.developer.sampleName'),
                t('extend.developer.sampleDescription'),
              )}
              onChange={(e) => setManifest(e.target.value)}
              spellCheck={false}
            />
          </label>
          <IssueList issues={issues} />
          <div>
            <button className="adm-btn adm-btn--primary" type="submit" disabled={busy || !manifest}>
              {t('extend.developer.register.submit')}
            </button>
          </div>
        </form>
      </section>

      {list === null ? (
        <p className="adm-muted">{t('common.loading')}</p>
      ) : list.length === 0 ? (
        <p className="adm-muted">{t('extend.developer.register.empty')}</p>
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
