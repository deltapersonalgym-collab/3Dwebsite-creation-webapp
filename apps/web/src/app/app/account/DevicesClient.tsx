'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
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
  const nameOf = (d: Device) =>
    [d.browser ?? t('security.devices.unknown'), d.system].filter(Boolean).join(' · ');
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
    <section className="adm-card adm-stack" aria-labelledby="devices">
      <h2 id="devices" className="adm-h2" style={{ margin: 0 }}>
        {t('security.devices.title')}
      </h2>
      <p style={{ margin: 0 }}>{t('security.devices.lead')}</p>
      {message && (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`adm-alert adm-alert--${message.kind}`}
        >
          {message.text}
        </div>
      )}
      <div className="adm-scroll">
        <table className="adm-table" data-testid="devices">
          <thead>
            <tr>
              <th scope="col">{t('security.devices.device')}</th>
              <th scope="col">{t('security.devices.lastSeen')}</th>
              <th scope="col">{t('security.devices.since')}</th>
              <th scope="col">{t('security.devices.action')}</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => (
              <tr key={d.id}>
                <th scope="row">{nameOf(d)}</th>
                <td>{fmt.dateTime(d.lastSeenAt)}</td>
                <td>{loggedInOn(d)}</td>
                <td>
                  {d.current ? (
                    <span className="adm-badge adm-badge--ok">{t('security.devices.current')}</span>
                  ) : (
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
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {others.length === 0 ? (
        <p className="adm-muted" style={{ margin: 0 }}>
          {t('security.devices.onlyThis')}
        </p>
      ) : (
        <button
          className="adm-btn"
          style={{ justifySelf: 'start' }}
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
    </section>
  );
}
