'use client';

import { Row, Rows, SettingsSection } from '@/components/Settings';
import { useT } from '@/i18n/client';
import type { MessageKey, Translate } from '@/i18n/t';
import { CrmConnection, CrmState } from './CrmConnection';
import { Recipients } from './Recipients';
import { documentLabel, SentDocuments } from './SentDocuments';
import type { Editing, FormInfo } from './types';

const PURPOSE: Record<FormInfo['purpose'], MessageKey> = {
  inquiry: 'content.forms.purpose.inquiry',
  document_request: 'content.forms.purpose.document_request',
  reservation: 'content.forms.purpose.reservation',
};

/** An unknown purpose keeps the name that the server gives it */
function purposeLabel(t: Translate, f: FormInfo): string {
  return Object.hasOwn(PURPOSE, f.purpose) ? t(PURPOSE[f.purpose]) : f.purposeLabel;
}

/** Who is told about a message, where it goes from here, and which file is sent back */
export function FormSettings({
  orgId,
  orgSlug,
  me,
  canManage,
  ...editing
}: Editing & { orgId: string; orgSlug: string; me: string | null; canManage: boolean }) {
  const t = useT();
  const { settings } = editing;
  const requests = settings.forms.filter((f) => f.purpose === 'document_request');
  return (
    <section aria-label={t('content.forms.settings.heading')}>
      <SettingsSection
        title={t('content.forms.settings.forms')}
        help={t('content.forms.settings.formsHelp')}
      >
        {settings.forms.length === 0 ? (
          <p className="adm-muted">{t('content.forms.settings.noForms')}</p>
        ) : (
          <ul className="adm-items">
            {settings.forms.map((f) => (
              <li key={`${f.sectionId}-${f.purpose}`}>
                <div>
                  {f.heading}
                  <p className="adm-meta">
                    {purposeLabel(t, f) !== f.heading && <span>{purposeLabel(t, f)}</span>}
                    <span>{t('content.forms.settings.formPage', { page: f.pageTitle })}</span>
                    {f.onlineOnly && <span>{t('content.forms.settings.onlineOnly')}</span>}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>
      <SettingsSection
        title={t('content.forms.settings.notify')}
        help={
          canManage ? t('content.forms.settings.notifyHelp') : t('content.forms.settings.readOnly')
        }
      >
        <Recipients {...editing} me={me} canManage={canManage} />
      </SettingsSection>
      {canManage ? (
        <>
          <SettingsSection
            title={t('content.forms.settings.crm')}
            help={t('content.forms.settings.crmHelp')}
          >
            <CrmConnection {...editing} />
          </SettingsSection>
          {requests.length > 0 && (
            <SettingsSection
              title={t('content.forms.settings.documents')}
              help={t('content.forms.settings.documentsHelp')}
            >
              <SentDocuments
                {...editing}
                orgId={orgId}
                assetsHref={`/app/${orgSlug}/assets`}
                forms={requests}
              />
            </SettingsSection>
          )}
        </>
      ) : (
        <SettingsSection
          title={t('content.forms.settings.destinations')}
          help={t('content.forms.settings.readOnly')}
        >
          <Rows>
            <Row label={t('content.forms.settings.crm')} testId="webhook-state">
              {settings.webhook ? (
                <span className="form-settings__state">
                  {settings.webhook.host} <CrmState settings={settings} />
                </span>
              ) : (
                t('common.none')
              )}
            </Row>
            {requests.map((f) => (
              <Row key={f.sectionId} label={documentLabel(t, f)}>
                {settings.documents.find((d) => d.sectionId === f.sectionId)?.filename ||
                  t('content.forms.settings.noDocument')}
              </Row>
            ))}
          </Rows>
        </SettingsSection>
      )}
    </section>
  );
}
