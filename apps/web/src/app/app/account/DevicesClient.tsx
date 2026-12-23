'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Notice } from '@/components/Notice';
import { SettingsSection } from '@/components/Settings';
import { useFormat, useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

interface Device {
  id: string;
  current: boolean;
  browser: string | null;
  system: string | null;
  createdAt: string;
  lastSeenAt: string;
}

/** The devices that are logged in, and how to log them out */
export function DevicesClient({ devices }: { devices: Device[] }) {
  const t = useT();
  const fmt = useFormat();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const others = devices.filter((d) => !d.current);
  const nameOf = (d: Device) => {
    const browser = d.browser ?? t('security.devices.unknown');
    return d.system ? t('security.devices.name', { browser, system: d.system }) : browser;
  };
  const loggedInOn = (d: Device) => fmt.dateTime(d.createdAt, { dateOnly: true });

  const run = async (end: () => Promise<string>) => {
    setPending(true);
    setMessage(null);
    try {
      setMessage({ kind: 'ok', text: await end() });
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

  return (
    <SettingsSection title={t('security.devices.title')} help={t('security.devices.lead')}>
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      <ul className="adm-items" aria-label={t('security.devices.title')} data-testid="devices">
        {devices.map((d) => (
          <li key={d.id}>
            <div>
              <div className="adm-titlerow">
                <strong>{nameOf(d)}</strong>
                {d.current && (
                  <span className="adm-badge adm-badge--ok">{t('security.devices.current')}</span>
                )}
              </div>
              <p className="adm-meta">
                <span>{t('security.devices.lastSeen', { date: fmt.dateTime(d.lastSeenAt) })}</span>
                <span>{t('security.devices.since', { date: loggedInOn(d) })}</span>
              </p>
            </div>
            {!d.current && (
              <button
                className="adm-btn adm-btn--small"
                disabled={pending}
                aria-label={t('security.devices.endOf', {
                  device: nameOf(d),
                  date: loggedInOn(d),
                })}
                onClick={() =>
                  run(async () => {
                    await apiFetch(`/api/v1/auth/sessions/${d.id}`, { method: 'DELETE' });
                    return t('security.devices.ended');
                  })
                }
              >
                {t('security.devices.end')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {others.length === 0 ? (
        <p className="adm-muted">{t('security.devices.onlyThis')}</p>
      ) : (
        <button
          className="adm-btn"
          disabled={pending}
          onClick={() =>
            run(async () => {
              const { ended } = await apiFetch<{ ended: number }>(
                '/api/v1/auth/sessions/end-others',
                { method: 'POST' },
              );
              return t('security.devices.endedOthers', { count: ended });
            })
          }
        >
          {t('security.devices.endOthers')}
        </button>
      )}
    </SettingsSection>
  );
}
