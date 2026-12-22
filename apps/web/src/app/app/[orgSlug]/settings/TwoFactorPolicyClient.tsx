'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useFormat, useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

const GRACE_DAYS = [0, 7, 14, 30];

/** Whether the members of this organization need two-factor login. Everybody sees it, owners can change it */
export function TwoFactorPolicyClient({
  orgId,
  canSet,
  requiredFrom,
  inForce,
  selfEnabled,
  missing,
  readOnly,
  setUpHref,
}: {
  orgId: string;
  canSet: boolean;
  requiredFrom: string | null;
  /** The grace period is over */
  inForce: boolean;
  /** The owner who looks at this has two-factor login themselves */
  selfEnabled: boolean;
  missing: { userId: string; displayName: string; email: string }[];
  readOnly: boolean;
  setUpHref: string;
}) {
  const t = useT();
  const fmt = useFormat();
  const router = useRouter();
  const [graceDays, setGraceDays] = useState(14);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const save = async (
    body: { required: true; graceDays: number } | { required: false },
    done: string,
  ) => {
    setPending(true);
    setMessage(null);
    try {
      await apiFetch(`/api/v1/orgs/${orgId}/two-factor`, { method: 'PUT', body });
      setMessage({ kind: 'ok', text: done });
      router.refresh();
    } catch (err) {
      setMessage({
        kind: 'error',
        text: err instanceof ApiError ? err.message : t('common.unexpectedError'),
      });
    } finally {
      setPending(false);
    }
  };

  const date = requiredFrom && fmt.dateTime(requiredFrom, { style: 'long' });
  return (
    <section className="adm-card adm-stack" aria-labelledby="two-factor-policy">
      <h2 className="adm-h2" id="two-factor-policy">
        {t('security.org.title')}
      </h2>
      <p className="adm-muted">{t('security.org.lead')}</p>
      {message && (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`adm-alert adm-alert--${message.kind}`}
        >
          {message.text}
        </div>
      )}
      <p style={{ margin: 0 }} data-testid="two-factor-policy-state">
        {date
          ? t(inForce ? 'security.org.requiredNow' : 'security.org.requiredFrom', { date })
          : t('security.org.optional')}
      </p>
      {canSet ? (
        <>
          {requiredFrom ? (
            <button
              className="adm-btn"
              style={{ justifySelf: 'start' }}
              disabled={pending || readOnly}
              onClick={() => save({ required: false }, t('security.org.madeOptional'))}
            >
              {t('security.org.makeOptional')}
            </button>
          ) : selfEnabled ? (
            <>
              <label className="adm-field">
                <span>{t('security.org.grace')}</span>
                <select value={graceDays} onChange={(e) => setGraceDays(Number(e.target.value))}>
                  {GRACE_DAYS.map((n) => (
                    <option key={n} value={n}>
                      {n === 0
                        ? t('security.org.graceNow')
                        : t('security.org.graceDays', { count: n })}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="adm-btn"
                style={{ justifySelf: 'start' }}
                disabled={pending || readOnly}
                onClick={() => save({ required: true, graceDays }, t('security.org.required'))}
              >
                {t('security.org.require')}
              </button>
            </>
          ) : (
            <p className="adm-alert adm-alert--warn" style={{ margin: 0 }}>
              {t('security.org.selfFirst')} <a href={setUpHref}>{t('security.twoFactor.setUp')}</a>
            </p>
          )}
          {missing.length === 0 ? (
            <p style={{ margin: 0 }}>{t('security.org.everyone')}</p>
          ) : (
            <div>
              <h3 id="two-factor-missing" style={{ margin: 0, fontSize: 'inherit' }}>
                {t('security.org.missing', { count: missing.length })}
              </h3>
              <ul aria-labelledby="two-factor-missing" style={{ margin: 0 }}>
                {missing.map((m) => (
                  <li key={m.userId}>
                    {m.displayName} <span className="adm-muted">{m.email}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : (
        <p className="adm-muted">{t('security.org.ownersOnly')}</p>
      )}
    </section>
  );
}
