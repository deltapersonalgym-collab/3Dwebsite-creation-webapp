'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/Dialog';
import { SecretDialog } from '@/components/SecretDialog';
import { useAction } from '@/components/useAction';
import { useEarlyText } from '@/components/useEarlyText';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import type { Editing, Settings } from './types';

/** Whether messages are being passed on to the connected system */
export function CrmState({ settings }: { settings: Settings }) {
  const t = useT();
  if (!settings.webhook) return null;
  return (
    <>
      {settings.webhook.paused ? (
        <span className="adm-badge adm-badge--warn">{t('content.forms.settings.paused')}</span>
      ) : (
        <span className="adm-badge adm-badge--ok">{t('content.forms.settings.active')}</span>
      )}
      {settings.pausedDeliveries > 0 && (
        <span className="adm-muted">
          {t('content.forms.settings.held', { count: settings.pausedDeliveries })}
        </span>
      )}
    </>
  );
}

export function CrmConnection({ base, settings, onChange, reload }: Editing) {
  const t = useT();
  const current = settings.webhook;
  const [url, setUrl] = useState(current?.url ?? '');
  const early = useEarlyText(setUrl);
  const [changing, setChanging] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const { run, pending, message } = useAction({ reload });
  const { ask, element } = useConfirm();

  const save = async (webhookUrl: string | null) => {
    const r = await apiFetch<{ settings: Settings; webhookSecret: string | null }>(
      `${base}/forms`,
      { method: 'PUT', body: { webhookUrl } },
    );
    onChange(r.settings);
    setUrl(r.settings.webhook?.url ?? '');
    setChanging(false);
    setSecret(r.webhookSecret);
  };
  const pause = (paused: boolean) =>
    run(async () => {
      const r = await apiFetch<{ resumed: number }>(`${base}/forms/webhook-pause`, {
        body: { paused },
      });
      return paused
        ? t('content.forms.notice.paused')
        : t('content.forms.notice.resumed', { count: r.resumed });
    });
  const rotate = () =>
    ask({
      title: t('content.forms.notice.rotateTitle'),
      text: t('content.forms.notice.rotateText'),
      action: t('content.forms.settings.rotate'),
      danger: true,
      run: async () => {
        const r = await apiFetch<{ webhookSecret: string }>(`${base}/forms/webhook-secret`, {
          method: 'POST',
        });
        setSecret(r.webhookSecret);
      },
    });
  const disconnect = () =>
    ask({
      title: t('content.forms.notice.disconnectTitle'),
      text: t('content.forms.notice.disconnectText'),
      action: t('content.forms.settings.disconnect'),
      danger: true,
      run: async () => {
        await save(null);
        run(async () => t('content.forms.notice.disconnected'));
      },
    });

  return (
    <>
      {current && (
        <div className="form-settings__webhook" data-testid="webhook-state">
          <p className="form-settings__state">
            {t('content.forms.settings.webhookState', { host: current.host })}{' '}
            <CrmState settings={settings} />
          </p>
          <div className="adm-actions">
            <button
              type="button"
              className="adm-btn adm-btn--small"
              disabled={pending}
              onClick={() => pause(!current.paused)}
            >
              {current.paused
                ? t('content.forms.settings.resume')
                : t('content.forms.settings.pause')}
            </button>
            {!changing && (
              <button
                type="button"
                className="adm-btn adm-btn--small adm-btn--ghost"
                disabled={pending}
                onClick={() => setChanging(true)}
              >
                {t('content.forms.settings.changeUrl')}
              </button>
            )}
            <button
              type="button"
              className="adm-btn adm-btn--small adm-btn--ghost"
              disabled={pending}
              onClick={() => void rotate()}
            >
              {t('content.forms.settings.rotate')}
            </button>
            <button
              type="button"
              className="adm-btn adm-btn--small adm-btn--ghost adm-btn--danger"
              disabled={pending}
              onClick={() => void disconnect()}
            >
              {t('content.forms.settings.disconnect')}
            </button>
          </div>
        </div>
      )}
      {(!current || changing) && (
        <form
          method="post"
          className="adm-stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await save(url);
              return current
                ? t('content.forms.notice.urlChanged')
                : t('content.forms.notice.connected');
            });
          }}
        >
          <label className="adm-field">
            <span>{t('content.forms.settings.webhookUrl')}</span>
            <input
              ref={early}
              name="webhookUrl"
              type="url"
              required
              // The form has just been opened to type in it
              autoFocus={changing}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://crm.example.com/hooks/voxigon"
            />
            <small className="adm-sub">{t('content.forms.settings.webhookHint')}</small>
          </label>
          <div className="adm-actions">
            <button className="adm-btn" type="submit" disabled={pending}>
              {current ? t('content.forms.settings.saveUrl') : t('content.forms.settings.connect')}
            </button>
            {current && (
              <button
                type="button"
                className="adm-btn adm-btn--ghost"
                onClick={() => {
                  setChanging(false);
                  setUrl(current.url);
                }}
              >
                {t('common.cancel')}
              </button>
            )}
          </div>
        </form>
      )}
      {message}
      {element}
      {secret && (
        <SecretDialog
          title={t('content.forms.secret.heading')}
          secret={secret}
          testId="webhook-secret"
          onClose={() => setSecret(null)}
        >
          {t('content.forms.secret.body')}
        </SecretDialog>
      )}
    </>
  );
}
