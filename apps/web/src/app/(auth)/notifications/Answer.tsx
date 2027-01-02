'use client';

import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

interface Address {
  email: string;
  orgName: string;
  receives: boolean;
  asked: boolean;
}

export function Answer({ token, opened }: { token: string; opened: Address | null }) {
  const t = useT();
  const [address, setAddress] = useState(opened);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const answered = address !== opened;
  // The button that was pressed is gone. What has changed is said by the new heading
  useEffect(() => {
    if (answered) heading.current?.focus();
  }, [answered, address]);

  if (!address)
    return (
      <div className="adm-card adm-stack">
        <h1 ref={heading} tabIndex={-1} className="adm-h1">
          {t('auth.notify.unusable')}
        </h1>
        <p>{t('auth.notify.unusableLead')}</p>
      </div>
    );

  const { email, orgName: org, receives, asked } = address;
  const answer = async (receive: boolean) => {
    setPending(true);
    setError(null);
    try {
      const r = await apiFetch<{ address: Address }>('/api/v1/notification-addresses', {
        body: { token, receive },
      });
      setAddress(r.address);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'link_unusable') setAddress(null);
      else setError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
    } finally {
      setPending(false);
    }
  };
  const button = (receive: boolean, text: string, primary = false) => (
    <button
      type="button"
      className={primary ? 'adm-btn adm-btn--primary' : 'adm-btn'}
      disabled={pending}
      onClick={() => void answer(receive)}
    >
      {text}
    </button>
  );
  return (
    <div className="adm-card adm-stack">
      <h1 ref={heading} tabIndex={-1} className="adm-h1">
        {asked
          ? t('auth.notify.ask')
          : receives
            ? t('auth.notify.receiving')
            : t('auth.notify.stopped')}
      </h1>
      <p>
        {asked
          ? t('auth.notify.askLead', { org, email })
          : receives
            ? t('auth.notify.receivingLead', { org, email })
            : t('auth.notify.stoppedLead', { org, email })}
      </p>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      <div className="adm-actions">
        {!receives && button(true, t('auth.notify.receive'), asked)}
        {(asked || receives) &&
          button(false, asked ? t('auth.notify.refuse') : t('auth.notify.stop'))}
      </div>
    </div>
  );
}
