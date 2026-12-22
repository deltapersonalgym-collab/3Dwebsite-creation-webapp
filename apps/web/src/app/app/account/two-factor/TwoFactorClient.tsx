'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { AsyncForm, Field } from '@/components/Form';
import { Notice } from '@/components/Notice';
import { SettingsSection } from '@/components/Settings';
import { useFormat, useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { RecoveryCodes } from './RecoveryCodes';
import { SetupClient } from './SetupClient';

interface Props {
  email: string;
  /** Nobody has shown yet that the address belongs to this user */
  confirmFirst: boolean;
  /** Where to go once two-factor login is on */
  next: string;
  enabledAt: string | null;
  codesLeft: number;
  /** Who demands two-factor login, as sentences */
  reasons: string[];
  /** Names of the organizations that cannot be opened without it */
  closedWithout: string[];
}

const FEW_CODES = 3;

export function TwoFactorClient(props: Props) {
  const t = useT();
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  /** Shown once, right after they were made */
  const [codes, setCodes] = useState<{ list: string[]; after: 'setup' | 'renew' } | null>(null);

  const alert = message && <Notice kind="ok">{message}</Notice>;
  if (codes)
    return (
      <>
        {alert}
        <RecoveryCodes
          email={props.email}
          codes={codes.list}
          onSaved={() => {
            if (codes.after === 'setup') return window.location.assign(props.next);
            setMessage(null);
            setCodes(null);
            router.refresh();
          }}
        />
      </>
    );
  if (!props.enabledAt)
    return (
      <>
        {alert}
        <SetupClient
          reasons={props.reasons}
          unconfirmed={props.confirmFirst ? props.email : null}
          onEnabled={(list) => {
            setMessage(t('security.twoFactor.enabled'));
            setCodes({ list, after: 'setup' });
          }}
        />
      </>
    );
  return (
    <>
      {alert}
      <Manage
        {...props}
        enabledAt={props.enabledAt}
        onRenewed={(list) => {
          setMessage(t('security.recovery.renewed'));
          setCodes({ list, after: 'renew' });
        }}
        onDisabled={() => {
          setMessage(t('security.twoFactor.disabled'));
          router.refresh();
        }}
      />
    </>
  );
}

function Manage({
  enabledAt,
  codesLeft,
  closedWithout,
  onRenewed,
  onDisabled,
}: Props & {
  enabledAt: string;
  onRenewed: (codes: string[]) => void;
  onDisabled: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const [open, setOpen] = useState<'renew' | 'disable' | null>(null);
  return (
    <>
      <SettingsSection
        title={t('security.twoFactor.state')}
        aside={<span className="adm-badge adm-badge--ok">{t('security.twoFactor.on')}</span>}
      >
        <p>{t('security.twoFactor.since', { date: fmt.dateTime(enabledAt, { style: 'long' }) })}</p>
        <button
          type="button"
          className="adm-btn adm-btn--danger"
          onClick={() => setOpen('disable')}
        >
          {t('security.twoFactor.disable')}
        </button>
      </SettingsSection>
      <SettingsSection title={t('security.recovery.title')} help={t('security.recovery.lead')}>
        <p>{t('security.recovery.left', { count: codesLeft })}</p>
        {codesLeft <= FEW_CODES && (
          <p className="adm-alert adm-alert--warn">{t('security.recovery.few')}</p>
        )}
        <button type="button" className="adm-btn" onClick={() => setOpen('renew')}>
          {t('security.recovery.renew')}
        </button>
      </SettingsSection>
      {open === 'renew' && (
        <Prove
          title={t('security.recovery.renewTitle')}
          lead={t('security.recovery.renewLead')}
          action={t('security.recovery.renew')}
          onClose={() => setOpen(null)}
          onProof={async (body) => {
            const r = await apiFetch<{ recoveryCodes: string[] }>(
              '/api/v1/auth/two-factor/recovery-codes',
              { body },
            );
            onRenewed(r.recoveryCodes);
          }}
        />
      )}
      {open === 'disable' && (
        <Prove
          title={t('security.twoFactor.disableTitle')}
          lead={t('security.twoFactor.disableLead')}
          warnings={closedWithout.map((org) => t('security.twoFactor.disableRequired', { org }))}
          action={t('security.twoFactor.disable')}
          danger
          onClose={() => setOpen(null)}
          onProof={async (body) => {
            await apiFetch('/api/v1/auth/two-factor/disable', { body });
            onDisabled();
          }}
        />
      )}
    </>
  );
}

/** Both changes ask for the password and a code: a borrowed login must not be enough */
function Prove({
  title,
  lead,
  warnings = [],
  action,
  danger,
  onClose,
  onProof,
}: {
  title: string;
  lead: string;
  warnings?: string[];
  action: string;
  danger?: boolean;
  onClose: () => void;
  onProof: (body: {
    password: FormDataEntryValue | null;
    code: FormDataEntryValue | null;
  }) => Promise<void>;
}) {
  const t = useT();
  return (
    <Dialog title={title} onClose={onClose}>
      <AsyncForm
        submitLabel={action}
        danger={danger}
        onCancel={onClose}
        onSubmit={(f) => onProof({ password: f.get('password'), code: f.get('code') })}
      >
        <div className="adm-dialog__text">
          <p>{lead}</p>
          {warnings.map((w) => (
            <p key={w}>
              <strong>{w}</strong>
            </p>
          ))}
        </div>
        <Field label={t('security.twoFactor.password')}>
          <input name="password" type="password" autoComplete="current-password" required />
        </Field>
        <Field label={t('security.twoFactor.codeOrRecovery')}>
          <input
            name="code"
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
        </Field>
      </AsyncForm>
    </Dialog>
  );
}
