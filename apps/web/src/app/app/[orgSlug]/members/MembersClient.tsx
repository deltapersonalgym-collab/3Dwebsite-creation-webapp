'use client';

import { useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { UI_LOCALE_LABELS, UI_LOCALES } from '@/i18n/locales';

type Role = 'owner' | 'admin' | 'editor' | 'approver' | 'publisher' | 'viewer';

export function MembersClient(props: {
  orgId: string;
  meId: string;
  canManage: boolean;
  isOwner: boolean;
  /** 役割のコード（表示の順） */
  roles: Role[];
  members: { userId: string; email: string; displayName: string; role: Role; joinedAt: string }[];
  invitations: { id: string; email: string; role: Role; expiresAt: string }[];
}) {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const roleLabel = (r: Role) => t(`org.members.roles.${r}`);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const upgrade = useUpgradePrompt(props.orgId);
  const roles = props.roles.filter((r) => r !== 'owner' || props.isOwner);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMessage({ kind: 'ok', text: ok });
      window.location.reload();
    } catch (e) {
      setMessage({
        kind: 'error',
        text: e instanceof ApiError ? e.message : t('org.members.failed'),
      });
    }
  };
  return (
    <div className="adm-stack">
      {upgrade.element}
      {message && (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`adm-alert adm-alert--${message.kind}`}
        >
          {message.text}
        </div>
      )}
      <div className="adm-card adm-scroll">
        <table className="adm-table">
          <thead>
            <tr>
              <th>{t('org.members.name')}</th>
              <th>{t('org.members.email')}</th>
              <th>{t('org.members.role')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {props.members.map((m) => (
              <tr key={m.userId}>
                <td>{m.displayName}</td>
                <td>{m.email}</td>
                <td>
                  {props.canManage && m.userId !== props.meId ? (
                    <select
                      className="adm-input"
                      aria-label={t('org.members.roleOf', { name: m.displayName })}
                      defaultValue={m.role}
                      onChange={(e) =>
                        run(
                          () =>
                            apiFetch(`/api/v1/orgs/${props.orgId}/members/${m.userId}`, {
                              method: 'PATCH',
                              body: { role: e.target.value },
                            }),
                          t('org.members.roleChanged'),
                        )
                      }
                    >
                      {props.roles.map((r) => (
                        <option key={r} value={r} disabled={r === 'owner' && !props.isOwner}>
                          {roleLabel(r)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    roleLabel(m.role)
                  )}
                </td>
                <td>
                  {(props.canManage || m.userId === props.meId) && (
                    <button
                      className="adm-btn adm-btn--small adm-btn--danger"
                      onClick={() => {
                        if (
                          confirm(
                            m.userId === props.meId
                              ? t('org.members.leaveConfirm')
                              : t('org.members.removeConfirm', { name: m.displayName }),
                          )
                        )
                          run(
                            () =>
                              apiFetch(`/api/v1/orgs/${props.orgId}/members/${m.userId}`, {
                                method: 'DELETE',
                              }),
                            t('org.members.removed'),
                          );
                      }}
                    >
                      {m.userId === props.meId ? t('org.members.leave') : t('org.members.remove')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.canManage && (
        <div className="adm-card adm-stack">
          <h2 className="adm-h2">{t('org.members.invite')}</h2>
          <AsyncForm
            className="adm-row"
            submitLabel={t('org.members.inviteSubmit')}
            onError={upgrade.show}
            onSubmit={async (f) => {
              await apiFetch(`/api/v1/orgs/${props.orgId}/invitations`, {
                body: { email: f.get('email'), role: f.get('role'), locale: f.get('locale') },
              });
              setMessage({ kind: 'ok', text: t('org.members.invited') });
              window.location.reload();
            }}
          >
            <Field label={t('org.members.inviteEmail')}>
              <input name="email" type="email" required />
            </Field>
            <Field label={t('org.members.role')}>
              <select name="role" defaultValue="editor">
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('org.members.inviteLocale')}>
              <select name="locale" defaultValue={locale}>
                {UI_LOCALES.map((l) => (
                  <option key={l} value={l} lang={l}>
                    {UI_LOCALE_LABELS[l]}
                  </option>
                ))}
              </select>
            </Field>
          </AsyncForm>
          {props.invitations.length > 0 && (
            <ul className="adm-list" aria-label={t('org.members.pending')}>
              {props.invitations.map((i) => (
                <li key={i.id} className="adm-row">
                  <span>{i.email}</span>
                  <span className="adm-badge">{roleLabel(i.role)}</span>
                  <span className="adm-muted">
                    {t('org.members.expires', {
                      date: fmt.dateTime(i.expiresAt, { dateOnly: true }),
                    })}
                  </span>
                  <button
                    className="adm-btn adm-btn--small"
                    onClick={() =>
                      run(
                        () =>
                          apiFetch(`/api/v1/orgs/${props.orgId}/invitations/${i.id}`, {
                            method: 'DELETE',
                          }),
                        t('org.members.revoked'),
                      )
                    }
                  >
                    {t('org.members.revoke')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
