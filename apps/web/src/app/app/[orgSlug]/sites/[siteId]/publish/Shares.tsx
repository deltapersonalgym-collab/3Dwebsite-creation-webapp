'use client';

import { useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { Dialog, useConfirm } from '@/components/Dialog';
import { AsyncForm, Field } from '@/components/Form';
import { Waiting, type useData } from '@/components/useData';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { num, useWhen, type Acts } from './parts';
import type { Share } from './types';

/** Links that show the draft to named people before it is published */
export function Shares({
  acts,
  base,
  shares,
  canEdit,
  stopped,
}: {
  acts: Acts;
  base: string;
  shares: ReturnType<typeof useData<{ shares: Share[] }>>;
  canEdit: boolean;
  /** The operator has stopped the site: the links do not open, and there are no new ones */
  stopped: boolean;
}) {
  const t = useT();
  const when = useWhen();
  const confirm = useConfirm();
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<Share | null>(null);
  const list = shares.data?.shares;

  const revoke = async (s: Share) => {
    const yes = await confirm.ask({
      title: t('publish.shares.revokeTitle', { name: s.label }),
      text: t('publish.shares.revokeText'),
      action: t('publish.shares.revokeAction'),
      danger: true,
    });
    if (yes)
      acts.act('shares', async () => {
        await apiFetch(`${base}/shares/${s.id}/revoke`, { method: 'POST' });
        await shares.reload();
        return t('publish.shares.revokedNotice');
      });
  };

  return (
    <section className="adm-part" aria-label={t('publish.shares.region')}>
      {confirm.element}
      {creating && (
        <CreateShare
          base={base}
          onClose={() => setCreating(false)}
          onCreated={async (share) => {
            await shares.reload();
            setCreating(false);
            setCreated(share);
          }}
        />
      )}
      {created && <CreatedShare share={created} onClose={() => setCreated(null)} />}
      <div className="adm-part__head">
        <h2 className="adm-h2">{t('publish.shares.title')}</h2>
        {canEdit && !stopped && (
          <button type="button" className="adm-btn" onClick={() => setCreating(true)}>
            {t('publish.shares.create')}
          </button>
        )}
      </div>
      <p className="adm-part__lead">{t('publish.shares.lead')}</p>
      {acts.messageAt('shares')}
      {!list && <Waiting on={[shares]} rows={2} />}
      {list && list.length > 0 && (
        <ul className="adm-items publish-shares" aria-label={t('publish.shares.list')}>
          {list.map((s) => (
            <li key={s.id}>
              <div>
                <div className="publish-state">
                  <strong>{s.label}</strong>
                  <span className={`adm-badge${s.active && !stopped ? ' adm-badge--ok' : ''}`}>
                    {t(
                      s.active
                        ? stopped
                          ? 'publish.shares.status.stopped'
                          : 'publish.shares.status.active'
                        : s.revokedAt
                          ? 'publish.shares.status.revoked'
                          : 'publish.shares.status.expired',
                    )}
                  </span>
                </div>
                <div className="adm-meta">
                  <span>
                    {s.revisionNumber
                      ? t('publish.version', { number: num(s.revisionNumber) })
                      : t('publish.shares.latestDraft')}
                  </span>
                  <span>{t('publish.shares.until', { when: when(s.expiresAt) })}</span>
                  <span>{s.emails.join(t('publish.listSeparator'))}</span>
                </div>
              </div>
              {s.active && (
                <div className="publish-shares__actions">
                  {!stopped && (
                    <CopyButton
                      text={s.url}
                      label={t('publish.shares.copy')}
                      className="adm-btn adm-btn--small adm-btn--ghost"
                    />
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      className="adm-btn adm-btn--small adm-btn--ghost adm-btn--danger"
                      disabled={acts.busy}
                      onClick={() => void revoke(s)}
                    >
                      {t('publish.shares.revoke')}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CreateShare({
  base,
  onClose,
  onCreated,
}: {
  base: string;
  onClose: () => void;
  onCreated: (share: Share) => Promise<void>;
}) {
  const t = useT();
  return (
    <Dialog title={t('publish.shares.create')} onClose={onClose}>
      <AsyncForm
        submitLabel={t('publish.shares.createAction')}
        onCancel={onClose}
        onSubmit={async (data) => {
          const { share } = await apiFetch<{ share: Share }>(`${base}/shares`, {
            body: {
              label: data.get('label'),
              emails: String(data.get('emails'))
                .split(/[\s,、]+/)
                .filter(Boolean),
              expiresInDays: Number(data.get('days')),
              pinRevision: data.has('pin'),
            },
          });
          await onCreated(share);
        }}
      >
        <Field label={t('publish.shares.name')}>
          <input name="label" placeholder={t('publish.shares.namePlaceholder')} required />
        </Field>
        <Field label={t('publish.shares.emails')}>
          <textarea name="emails" rows={3} required />
        </Field>
        <Field label={t('publish.shares.expiry')}>
          <select name="days" defaultValue={14}>
            {[7, 14, 30].map((count) => (
              <option key={count} value={count}>
                {t('publish.shares.days', { count })}
              </option>
            ))}
          </select>
        </Field>
        <label className="adm-check">
          <input type="checkbox" name="pin" defaultChecked />
          <span>
            {t('publish.shares.pin')}
            <small className="adm-sub">{t('publish.shares.pinNote')}</small>
          </span>
        </label>
      </AsyncForm>
    </Dialog>
  );
}

/** The link is of no use before somebody sends it */
function CreatedShare({ share, onClose }: { share: Share; onClose: () => void }) {
  const t = useT();
  return (
    <Dialog title={t('publish.shares.createdTitle')} onClose={onClose}>
      <p className="adm-dialog__text">{t('publish.shares.createdText')}</p>
      <code className="adm-secret" data-testid="share-url">
        {share.url}
      </code>
      <div className="adm-actions">
        <CopyButton
          text={share.url}
          label={t('publish.shares.copy')}
          className="adm-btn adm-btn--primary"
        />
        <button type="button" className="adm-btn" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
    </Dialog>
  );
}
