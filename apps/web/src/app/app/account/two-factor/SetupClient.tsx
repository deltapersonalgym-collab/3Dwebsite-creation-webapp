'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { Notice } from '@/components/Notice';
import { SettingsSection } from '@/components/Settings';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

interface Setup {
  secret: string;
  uri: string;
  qr: { size: number; path: string };
}

/** Password, then the QR code and a first code from the app */
export function SetupClient({
  reasons,
  unconfirmed,
  onEnabled,
}: {
  reasons: string[];
  /** The address, when it has to be confirmed first */
  unconfirmed: string | null;
  onEnabled: (recoveryCodes: string[]) => void;
}) {
  const t = useT();
  const [setup, setSetup] = useState<Setup | null>(null);
  return (
    <>
      <div className="two-factor__lead">
        {reasons.length > 0 && (
          <div className="adm-alert adm-alert--warn" data-testid="two-factor-required">
            {reasons.map((r) => (
              <p key={r}>{r}</p>
            ))}
          </div>
        )}
        <p>{t('security.twoFactor.lead')}</p>
        <p className="adm-muted">{t('security.twoFactor.apps')}</p>
      </div>
      {setup ? (
        <Confirm setup={setup} onEnabled={onEnabled} />
      ) : unconfirmed ? (
        <ConfirmAddress email={unconfirmed} />
      ) : (
        <SettingsSection title={t('security.twoFactor.step1')}>
          <AsyncForm
            submitLabel={t('security.twoFactor.showQr')}
            onSubmit={async (f) => {
              setSetup(
                await apiFetch<Setup>('/api/v1/auth/two-factor/setup', {
                  body: { password: f.get('password') },
                }),
              );
            }}
          >
            <Field label={t('security.twoFactor.password')}>
              <input name="password" type="password" autoComplete="current-password" required />
            </Field>
          </AsyncForm>
        </SettingsSection>
      )}
    </>
  );
}

function ConfirmAddress({ email }: { email: string }) {
  const t = useT();
  const router = useRouter();
  const [sent, setSent] = useState(false);
  return (
    <SettingsSection title={t('security.twoFactor.confirmTitle')}>
      <p>{t('security.twoFactor.confirmLead', { email })}</p>
      {sent ? (
        <Notice kind="ok">{t('security.twoFactor.resent')}</Notice>
      ) : (
        <AsyncForm
          submitLabel={t('security.twoFactor.resend')}
          onSubmit={async () => {
            const r = await apiFetch<{ alreadyVerified: boolean }>(
              '/api/v1/auth/verify-email/resend',
              { body: {} },
            );
            if (r.alreadyVerified) router.refresh();
            else setSent(true);
          }}
        >
          {null}
        </AsyncForm>
      )}
    </SettingsSection>
  );
}

function Confirm({
  setup: { secret, uri, qr },
  onEnabled,
}: {
  setup: Setup;
  onEnabled: (recoveryCodes: string[]) => void;
}) {
  const t = useT();
  return (
    <>
      <SettingsSection
        title={t('security.twoFactor.step2')}
        help={t('security.twoFactor.scan')}
        takesFocus
      >
        <div className="two-factor__scan">
          <svg
            className="two-factor__qr"
            role="img"
            aria-label={t('security.twoFactor.qrLabel')}
            data-testid="two-factor-qr"
            viewBox={`0 0 ${qr.size} ${qr.size}`}
            width={208}
            height={208}
            shapeRendering="crispEdges"
          >
            <rect width={qr.size} height={qr.size} fill="#fff" />
            <path d={qr.path} fill="#000" />
          </svg>
          <div className="adm-stack">
            <p>{t('security.twoFactor.manual')}</p>
            {/* Groups of four are easier to type; apps ignore the spaces */}
            <code
              className="two-factor__key"
              aria-label={t('security.twoFactor.key')}
              data-testid="two-factor-key"
            >
              {secret.replace(/.{4}(?=.)/g, '$& ')}
            </code>
            <p>
              <a href={uri}>{t('security.twoFactor.openApp')}</a>
            </p>
          </div>
        </div>
      </SettingsSection>
      <SettingsSection title={t('security.twoFactor.step3')}>
        <AsyncForm
          submitLabel={t('security.twoFactor.enable')}
          onSubmit={async (f) => {
            const r = await apiFetch<{ recoveryCodes: string[] }>(
              '/api/v1/auth/two-factor/confirm',
              { body: { code: f.get('code') } },
            );
            onEnabled(r.recoveryCodes);
          }}
        >
          <Field label={t('security.twoFactor.code')}>
            <input
              className="adm-code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
            />
          </Field>
        </AsyncForm>
      </SettingsSection>
    </>
  );
}
