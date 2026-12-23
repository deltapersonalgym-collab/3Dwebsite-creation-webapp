'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useConfirm } from '@/components/Dialog';
import { SecretDialog } from '@/components/SecretDialog';
import { Row, Rows, SettingsSection } from '@/components/Settings';
import { useAction } from '@/components/useAction';
import { useData, Waiting } from '@/components/useData';
import { useT } from '@/i18n/client';
import type { MessageKey, Translate } from '@/i18n/t';
import { apiFetch } from '@/lib/api-client';

interface FormInfo {
  sectionId: string;
  pageTitle: string;
  heading: string;
  purpose: 'inquiry' | 'document_request' | 'reservation';
  purposeLabel: string;
  hasRequiredEmail: boolean;
}
interface SentDocument {
  sectionId: string;
  assetId: string;
  version: number;
  filename: string;
  latestVersion: number | null;
  missing: boolean;
}
interface DocumentAsset {
  asset: { id: string; name: string };
}
export interface Settings {
  notifyEmails: string[];
  webhook: { url: string; host: string; paused: boolean; hasSecret: boolean } | null;
  documents: SentDocument[];
  forms: FormInfo[];
  pausedDeliveries: number;
  updatedAt: string | null;
}

const PURPOSE: Record<FormInfo['purpose'], MessageKey> = {
  inquiry: 'content.forms.purpose.inquiry',
  document_request: 'content.forms.purpose.document_request',
  reservation: 'content.forms.purpose.reservation',
};

/** An unknown purpose keeps the name that the server gives it */
function purposeLabel(t: Translate, f: FormInfo): string {
  return Object.hasOwn(PURPOSE, f.purpose) ? t(PURPOSE[f.purpose]) : f.purposeLabel;
}

/** What the fields show for the saved settings */
const saved = (s: Settings) => ({
  emails: s.notifyEmails.join('\n'),
  webhookUrl: s.webhook?.url ?? '',
  documents: Object.fromEntries(s.documents.map((d) => [d.sectionId, d.assetId])) as Record<
    string,
    string
  >,
});

/** Who is told about a message, where it goes from here, and which file is sent back */
export function FormSettings({
  base,
  orgId,
  orgSlug,
  settings,
  canManage,
  onChange,
  reload,
}: {
  base: string;
  orgId: string;
  orgSlug: string;
  settings: Settings;
  canManage: boolean;
  onChange: (s: Settings) => void;
  reload: () => Promise<unknown>;
}) {
  const t = useT();
  const files = useData<{ assets: DocumentAsset[] }>(`/api/v1/orgs/${orgId}/assets?kind=document`);
  const [draft, setDraft] = useState(() => saved(settings));
  const [secret, setSecret] = useState<string | null>(null);
  const save = useAction({ reload });
  const crm = useAction({ reload });
  const { ask, element } = useConfirm();
  const busy = save.pending || crm.pending;
  const requests = settings.forms.filter((f) => f.purpose === 'document_request');

  const send = () =>
    save.run(async () => {
      const r = await apiFetch<{ settings: Settings; webhookSecret: string | null }>(
        `${base}/forms`,
        {
          method: 'PUT',
          body: {
            notifyEmails: draft.emails
              .split(/[\s,、]+/)
              .map((s) => s.trim())
              .filter(Boolean),
            webhookUrl: draft.webhookUrl.trim() || null,
            documents: Object.fromEntries(Object.entries(draft.documents).filter(([, v]) => v)),
          },
        },
      );
      onChange(r.settings);
      setDraft(saved(r.settings));
      setSecret(r.webhookSecret);
      return t('content.forms.notice.saved');
    });

  const pause = (paused: boolean) =>
    crm.run(async () => {
      const r = await apiFetch<{ resumed: number }>(`${base}/forms/webhook-pause`, {
        body: { paused },
      });
      return paused
        ? t('content.forms.notice.paused')
        : t('content.forms.notice.resumed', { count: r.resumed });
    });

  const rotate = () =>
    ask({
      title: t('content.forms.notice.rotateTitle'),
      text: t('content.forms.notice.rotateText'),
      action: t('content.forms.settings.rotate'),
      danger: true,
      run: async () => {
        const r = await apiFetch<{ webhookSecret: string }>(`${base}/forms/webhook-secret`, {
          method: 'POST',
        });
        setSecret(r.webhookSecret);
      },
    });

  const formList = (
    <ul className="adm-items">
      {settings.forms.map((f) => (
        <li key={f.sectionId}>
          <div>
            {f.heading}
            <p className="adm-meta">
              <span>{purposeLabel(t, f)}</span>
              <span>{t('content.forms.settings.formPage', { page: f.pageTitle })}</span>
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
  const state = settings.webhook && (
    <>
      {settings.webhook.paused ? (
        <span className="adm-badge adm-badge--warn">{t('content.forms.settings.paused')}</span>
      ) : (
        <span className="adm-badge adm-badge--ok">{t('content.forms.settings.active')}</span>
      )}
      {settings.pausedDeliveries > 0 && (
        <span className="adm-muted">
          {t('content.forms.settings.held', { count: settings.pausedDeliveries })}
        </span>
      )}
    </>
  );

  return (
    <section aria-label={t('content.forms.settings.heading')}>
      <SettingsSection
        title={t('content.forms.settings.forms')}
        help={t('content.forms.settings.formsHelp')}
      >
        {settings.forms.length === 0 ? (
          <p className="adm-muted">{t('content.forms.settings.noForms')}</p>
        ) : (
          formList
        )}
      </SettingsSection>
      {!canManage ? (
        <SettingsSection
          title={t('content.forms.settings.destinations')}
          help={t('content.forms.settings.readOnly')}
        >
          <Rows>
            <Row label={t('content.forms.settings.notify')}>
              {settings.notifyEmails.join(t('content.shared.listSeparator')) || t('common.none')}
            </Row>
            <Row label={t('content.forms.settings.crm')} testId="webhook-state">
              {settings.webhook ? (
                <span className="form-settings__state">
                  {settings.webhook.host} {state}
                </span>
              ) : (
                t('common.none')
              )}
            </Row>
            {requests.map((f) => (
              <Row
                key={f.sectionId}
                label={t('content.forms.settings.document', { heading: f.heading })}
              >
                {settings.documents.find((d) => d.sectionId === f.sectionId)?.filename ||
                  t('content.forms.settings.noDocument')}
              </Row>
            ))}
          </Rows>
        </SettingsSection>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <SettingsSection
            title={t('content.forms.settings.notify')}
            help={t('content.forms.settings.notifyHelp')}
          >
            <label className="adm-field">
              <span>{t('content.forms.settings.notifyEmails')}</span>
              <textarea
                name="notifyEmails"
                value={draft.emails}
                onChange={(e) => setDraft({ ...draft, emails: e.target.value })}
                rows={3}
                placeholder="sales@example.co.jp"
              />
              <span className="adm-sub">{t('content.forms.settings.notifyHint')}</span>
            </label>
          </SettingsSection>
          <SettingsSection
            title={t('content.forms.settings.crm')}
            help={t('content.forms.settings.crmHelp')}
          >
            <label className="adm-field">
              <span>{t('content.forms.settings.webhookUrl')}</span>
              <input
                name="webhookUrl"
                type="url"
                value={draft.webhookUrl}
                onChange={(e) => setDraft({ ...draft, webhookUrl: e.target.value })}
                placeholder="https://crm.example.com/hooks/voxigon"
              />
              <span className="adm-sub">{t('content.forms.settings.webhookHint')}</span>
            </label>
            {settings.webhook && (
              <div className="form-settings__webhook" data-testid="webhook-state">
                <p className="form-settings__state">
                  {t('content.forms.settings.webhookState', { host: settings.webhook.host })}{' '}
                  {state}
                </p>
                <div className="adm-actions">
                  <button
                    type="button"
                    className="adm-btn adm-btn--small"
                    disabled={busy}
                    onClick={() => pause(!settings.webhook!.paused)}
                  >
                    {settings.webhook.paused
                      ? t('content.forms.settings.resume')
                      : t('content.forms.settings.pause')}
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn--small adm-btn--ghost"
                    disabled={busy}
                    onClick={() => void rotate()}
                  >
                    {t('content.forms.settings.rotate')}
                  </button>
                </div>
              </div>
            )}
            {crm.message}
          </SettingsSection>
          {requests.length > 0 && (
            <SettingsSection
              title={t('content.forms.settings.documents')}
              help={t('content.forms.settings.documentsHelp')}
            >
              {requests.map((f) => (
                <DocumentField
                  key={f.sectionId}
                  form={f}
                  current={settings.documents.find((d) => d.sectionId === f.sectionId)}
                  files={files}
                  assetsHref={`/app/${orgSlug}/assets`}
                  value={draft.documents[f.sectionId] ?? ''}
                  onChange={(v) =>
                    setDraft({ ...draft, documents: { ...draft.documents, [f.sectionId]: v } })
                  }
                  busy={busy}
                  onLatest={() =>
                    save.run(async () => {
                      const r = await apiFetch<{ settings: Settings }>(
                        `${base}/forms/documents/${f.sectionId}/refresh`,
                        { method: 'POST' },
                      );
                      onChange(r.settings);
                      return t('content.forms.notice.documentRefreshed');
                    })
                  }
                />
              ))}
            </SettingsSection>
          )}
          <div className="form-settings__save">
            <button className="adm-btn adm-btn--primary" type="submit" disabled={busy}>
              {t('common.save')}
            </button>
            {save.message}
          </div>
        </form>
      )}
      {element}
      {secret && (
        <SecretDialog
          title={t('content.forms.secret.heading')}
          secret={secret}
          testId="webhook-secret"
          onClose={() => setSecret(null)}
        >
          {t('content.forms.secret.body')}
        </SecretDialog>
      )}
    </section>
  );
}

function DocumentField({
  form: f,
  current,
  files,
  assetsHref,
  value,
  onChange,
  busy,
  onLatest,
}: {
  form: FormInfo;
  current: SentDocument | undefined;
  files: ReturnType<typeof useData<{ assets: DocumentAsset[] }>>;
  assetsHref: string;
  value: string;
  onChange: (assetId: string) => void;
  busy: boolean;
  onLatest: () => void;
}) {
  const t = useT();
  const id = `doc-${f.sectionId}`;
  const documents = files.data?.assets ?? [];
  return (
    <div className="adm-field">
      <label htmlFor={id}>{t('content.forms.settings.document', { heading: f.heading })}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('content.forms.settings.noDocument')}</option>
        {current && !documents.some((a) => a.asset.id === current.assetId) && (
          <option value={current.assetId}>
            {current.filename || t('content.forms.settings.loadingFile')}
          </option>
        )}
        {documents.map((a) => (
          <option key={a.asset.id} value={a.asset.id}>
            {a.asset.name}
          </option>
        ))}
      </select>
      {current?.missing && (
        <span className="adm-sub adm-field__error">{t('content.forms.settings.missing')}</span>
      )}
      {current && !current.missing && (
        <span className="adm-sub">
          {t('content.forms.settings.sending', { version: String(current.version) })}
          {current.latestVersion !== null && (
            <>
              {' '}
              {t('content.forms.settings.newVersion', {
                version: String(current.latestVersion),
              })}{' '}
              <button type="button" className="adm-link" disabled={busy} onClick={onLatest}>
                {t('content.forms.settings.sendLatest')}
              </button>
            </>
          )}
        </span>
      )}
      {!f.hasRequiredEmail && (
        <span className="adm-sub">{t('content.forms.settings.noRequiredEmail')}</span>
      )}
      {files.failed !== null && <Waiting on={[files]} />}
      {files.data?.assets.length === 0 && (
        <span className="adm-sub">
          {t('content.forms.settings.noDocsBefore')}
          <Link href={assetsHref}>{t('content.forms.settings.noDocsLink')}</Link>
          {t('content.forms.settings.noDocsAfter')}
        </span>
      )}
    </div>
  );
}
