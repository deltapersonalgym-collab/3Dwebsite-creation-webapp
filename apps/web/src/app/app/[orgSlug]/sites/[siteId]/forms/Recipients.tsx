'use client';

import { useState } from 'react';
import { useAction } from '@/components/useAction';
import { useEarlyText } from '@/components/useEarlyText';
import { useFormat, useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import type { Editing, Recipient, Settings } from './types';

const MAX = 10;

/** The addresses that are told about messages. Only members get them without being asked first */
export function Recipients({
  base,
  settings,
  onChange,
  reload,
  me,
  canManage,
}: Editing & {
  /** The own address, if it is confirmed */
  me: string | null;
  canManage: boolean;
}) {
  const t = useT();
  const [email, setEmail] = useState('');
  const early = useEarlyText(setEmail);
  const action = useAction({ reload });
  const { recipients } = settings;

  const send = async (path: string, init: Parameters<typeof apiFetch>[1]) => {
    const r = await apiFetch<{ settings: Settings }>(`${base}/forms/addresses${path}`, init);
    onChange(r.settings);
    return r.settings.recipients;
  };
  const add = (address: string) =>
    action.run(async () => {
      const added = (await send('', { body: { email: address } })).find(
        (r) => r.email === address.trim().toLowerCase(),
      );
      setEmail('');
      return added?.state === 'waiting' && added.askedAt
        ? t('content.forms.notice.asked', { email: added.email })
        : t('content.forms.notice.added', { email: added?.email ?? address });
    });

  return (
    <>
      {recipients.length === 0 ? (
        <p className="adm-muted">{t('content.forms.settings.noRecipients')}</p>
      ) : (
        <ul className="adm-items" aria-label={t('content.forms.settings.notify')}>
          {recipients.map((r) => (
            <li key={r.id} data-testid="recipient" data-state={r.state}>
              <div>
                <strong>{r.email}</strong>
                <RecipientState recipient={r} />
              </div>
              {canManage && (
                <div className="adm-actions">
                  {r.canAsk && (
                    <button
                      type="button"
                      className="adm-btn adm-btn--small"
                      disabled={action.pending}
                      onClick={() =>
                        action.run(async () => {
                          await send(`/${r.id}/ask`, { method: 'POST' });
                          return t('content.forms.notice.asked', { email: r.email });
                        })
                      }
                    >
                      {r.askedAt
                        ? t('content.forms.settings.recipient.askAgain')
                        : t('content.forms.settings.recipient.ask')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="adm-btn adm-btn--small adm-btn--ghost"
                    aria-label={t('content.forms.settings.recipient.removeNamed', {
                      email: r.email,
                    })}
                    disabled={action.pending}
                    onClick={() =>
                      action.run(async () => {
                        await send(`/${r.id}`, { method: 'DELETE' });
                        return t('content.forms.notice.removed', { email: r.email });
                      })
                    }
                  >
                    {t('content.forms.settings.recipient.remove')}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage &&
        (recipients.length >= MAX ? (
          <p className="adm-muted">{t('content.forms.settings.full')}</p>
        ) : (
          <form
            method="post"
            className="adm-stack"
            onSubmit={(e) => {
              e.preventDefault();
              add(email);
            }}
          >
            <label className="adm-field">
              <span>{t('content.forms.settings.addAddress')}</span>
              <input
                ref={early}
                type="email"
                name="email"
                autoComplete="off"
                maxLength={254}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="sales@example.co.jp"
              />
              <small className="adm-sub">{t('content.forms.settings.addHint')}</small>
            </label>
            <div className="adm-actions">
              <button className="adm-btn" type="submit" disabled={action.pending}>
                {t('common.add')}
              </button>
              {me && !recipients.some((r) => r.email === me) && (
                <button
                  type="button"
                  className="adm-btn adm-btn--ghost"
                  disabled={action.pending}
                  onClick={() => add(me)}
                >
                  {t('content.forms.settings.addMyself')}
                </button>
              )}
            </div>
          </form>
        ))}
      {action.message}
    </>
  );
}

/** Whether messages reach an address, and what is missing if they do not */
function RecipientState({ recipient: r }: { recipient: Recipient }) {
  const t = useT();
  const fmt = useFormat();
  if (r.state === 'member' || r.state === 'accepted')
    return (
      <p className="adm-meta">
        <span className="adm-badge adm-badge--ok">
          {t('content.forms.settings.recipient.active')}
        </span>
        {r.state === 'member' && <span>{t('content.forms.settings.recipient.member')}</span>}
      </p>
    );
  if (r.state === 'declined')
    return (
      <p className="adm-meta">
        <span className="adm-badge">{t('content.forms.settings.recipient.declined')}</span>
        <span>{t('content.forms.settings.recipient.refused')}</span>
      </p>
    );
  return (
    <p className="adm-meta">
      <span className="adm-badge adm-badge--warn">
        {t('content.forms.settings.recipient.waiting')}
      </span>
      <span>
        {r.askedAt
          ? t('content.forms.settings.recipient.asked', { when: fmt.dateTime(r.askedAt) })
          : t('content.forms.settings.recipient.unasked')}
      </span>
    </p>
  );
}
