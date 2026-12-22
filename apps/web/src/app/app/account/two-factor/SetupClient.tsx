'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { StepHeading } from './StepHeading';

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
      <section className="adm-card adm-stack" aria-labelledby="about">
        <div className="adm-row">
          <h2 id="about" className="adm-h2" style={{ margin: 0 }}>
            {t('security.twoFactor.setUp')}
          </h2>
          <span className="adm-badge adm-badge--warn">{t('security.twoFactor.off')}</span>
        </div>
        {reasons.length > 0 && (
          <div className="adm-alert adm-alert--warn" data-testid="two-factor-required">
            {reasons.map((r) => (
              <p key={r} style={{ margin: 0 }}>
                {r}
              </p>
            ))}
          </div>
        )}
        <p style={{ margin: 0 }}>{t('security.twoFactor.lead')}</p>
        <p className="adm-muted" style={{ margin: 0 }}>
          {t('security.twoFactor.apps')}
        </p>
      </section>
      {setup ? (
        <Confirm setup={setup} onEnabled={onEnabled} />
      ) : unconfirmed ? (
        <ConfirmAddress email={unconfirmed} />
      ) : (
        <section className="adm-card adm-stack" aria-labelledby="step-1">
          <h2 id="step-1" className="adm-h2" style={{ margin: 0 }}>
            {t('security.twoFactor.step1')}
          </h2>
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
        </section>
      )}
    </>
  );
}

function ConfirmAddress({ email }: { email: string }) {
  const t = useT();
  const router = useRouter();
  const [sent, setSent] = useState(false);
  return (
    <section className="adm-card adm-stack" aria-labelledby="confirm-address">
      <h2 id="confirm-address" className="adm-h2" style={{ margin: 0 }}>
        {t('security.twoFactor.confirmTitle')}
      </h2>
      <p style={{ margin: 0 }}>{t('security.twoFactor.confirmLead', { email })}</p>
      {sent ? (
        <div role="status" className="adm-alert adm-alert--ok">
          {t('security.twoFactor.resent')}
        </div>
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
    </section>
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
      <section className="adm-card adm-stack" aria-labelledby="step-2">
        <StepHeading id="step-2">{t('security.twoFactor.step2')}</StepHeading>
        <p style={{ margin: 0 }}>{t('security.twoFactor.scan')}</p>
        <svg
          role="img"
          aria-label={t('security.twoFactor.qrLabel')}
          data-testid="two-factor-qr"
          viewBox={`0 0 ${qr.size} ${qr.size}`}
          width={240}
          height={240}
          shapeRendering="crispEdges"
        >
          <rect width={qr.size} height={qr.size} fill="#fff" />
          <path d={qr.path} fill="#000" />
        </svg>
        <p style={{ margin: 0 }}>
          <a href={uri}>{t('security.twoFactor.openApp')}</a>
        </p>
        <p style={{ margin: 0 }}>{t('security.twoFactor.manual')}</p>
        <dl className="forms-admin__fields">
          <dt>{t('security.twoFactor.key')}</dt>
          <dd>
            {/* Groups of four are easier to type; apps ignore the spaces */}
            <code data-testid="two-factor-key" style={{ overflowWrap: 'anywhere' }}>
              {secret.replace(/.{4}(?=.)/g, '$& ')}
            </code>
          </dd>
        </dl>
      </section>
      <section className="adm-card adm-stack" aria-labelledby="step-3">
        <h2 id="step-3" className="adm-h2" style={{ margin: 0 }}>
          {t('security.twoFactor.step3')}
        </h2>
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
            <input name="code" inputMode="numeric" autoComplete="one-time-code" required />
          </Field>
        </AsyncForm>
      </section>
    </>
  );
}
