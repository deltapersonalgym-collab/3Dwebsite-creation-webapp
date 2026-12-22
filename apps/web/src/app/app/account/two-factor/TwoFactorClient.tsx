'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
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

  const alert = message && (
    <div role="status" className="adm-alert adm-alert--ok">
      {message}
    </div>
  );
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
  /** Both changes ask for the password and a code: a borrowed login must not be enough */
  const proof = (
    <>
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
    </>
  );
  const body = (f: FormData) => ({ password: f.get('password'), code: f.get('code') });
  return (
    <>
      <section className="adm-card adm-stack" aria-labelledby="status">
        <div className="adm-row">
          <h2 id="status" className="adm-h2" style={{ margin: 0 }}>
            {t('security.twoFactor.title')}
          </h2>
          <span className="adm-badge adm-badge--ok">{t('security.twoFactor.on')}</span>
        </div>
        <p style={{ margin: 0 }}>
          {t('security.twoFactor.since', { date: fmt.dateTime(enabledAt, { style: 'long' }) })}
        </p>
        <dl className="forms-admin__fields">
          <dt>{t('security.recovery.title')}</dt>
          <dd>{t('security.recovery.left', { count: codesLeft })}</dd>
        </dl>
        {codesLeft <= FEW_CODES && (
          <p className="adm-alert adm-alert--warn" style={{ margin: 0 }}>
            {t('security.recovery.few')}
          </p>
        )}
      </section>
      <section className="adm-card adm-stack" aria-labelledby="renew">
        <h2 id="renew" className="adm-h2" style={{ margin: 0 }}>
          {t('security.recovery.renewTitle')}
        </h2>
        <p style={{ margin: 0 }}>{t('security.recovery.renewLead')}</p>
        <AsyncForm
          submitLabel={t('security.recovery.renew')}
          onSubmit={async (f) => {
            const r = await apiFetch<{ recoveryCodes: string[] }>(
              '/api/v1/auth/two-factor/recovery-codes',
              { body: body(f) },
            );
            onRenewed(r.recoveryCodes);
          }}
        >
          {proof}
        </AsyncForm>
      </section>
      <section className="adm-card adm-stack" aria-labelledby="disable">
        <h2 id="disable" className="adm-h2" style={{ margin: 0 }}>
          {t('security.twoFactor.disableTitle')}
        </h2>
        <p style={{ margin: 0 }}>{t('security.twoFactor.disableLead')}</p>
        {closedWithout.length > 0 && (
          <ul className="adm-alert adm-alert--warn" style={{ margin: 0 }}>
            {closedWithout.map((org) => (
              <li key={org} style={{ marginInlineStart: '1em' }}>
                {t('security.twoFactor.disableRequired', { org })}
              </li>
            ))}
          </ul>
        )}
        <AsyncForm
          submitLabel={t('security.twoFactor.disable')}
          onSubmit={async (f) => {
            await apiFetch('/api/v1/auth/two-factor/disable', { body: body(f) });
            onDisabled();
          }}
        >
          {proof}
        </AsyncForm>
      </section>
    </>
  );
}
