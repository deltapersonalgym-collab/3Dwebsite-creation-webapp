'use client';

import { useOptimistic, useRef } from 'react';
import { useConfirm } from '@/components/Dialog';
import { AsyncForm, Field } from '@/components/Form';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useAction } from '@/components/useAction';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { UI_LOCALE_LABELS, UI_LOCALES } from '@/i18n/locales';
import { apiFetch } from '@/lib/api-client';

type Role = 'owner' | 'admin' | 'editor' | 'approver' | 'publisher' | 'viewer';

interface Member {
  userId: string;
  email: string;
  displayName: string;
  role: Role;
  joinedAt: string;
}

export function MembersClient(props: {
  orgId: string;
  meId: string;
  canManage: boolean;
  isOwner: boolean;
  /** 役割のコード（表示の順） */
  roles: Role[];
  members: Member[];
  invitations: { id: string; email: string; role: Role; expiresAt: string }[];
}) {
  const t = useT();
  const fmt = useFormat();
  const base = `/api/v1/orgs/${props.orgId}`;
  const action = useAction();
  const { run } = action;
  const confirm = useConfirm();
  // The new role shows at once and goes back by itself when the server refuses it
  const [members, showRole] = useOptimistic(
    props.members,
    (list, next: { userId: string; role: Role }) =>
      list.map((m) => (m.userId === next.userId ? { ...m, role: next.role } : m)),
  );

  const remove = async (m: Member) => {
    const me = m.userId === props.meId;
    const done = await confirm.ask({
      title: me
        ? t('org.members.leaveConfirm')
        : t('org.members.removeConfirm', { name: m.displayName }),
      text: me ? t('org.members.leaveText') : t('org.members.removeText'),
      action: me ? t('org.members.leave') : t('org.members.remove'),
      danger: true,
      run: () => apiFetch(`${base}/members/${m.userId}`, { method: 'DELETE' }),
    });
    if (!done) return;
    // Nothing of this organization can be opened any more
    if (me) window.location.assign('/app');
    else run(async () => t('org.members.removed', { name: m.displayName }));
  };

  return (
    <>
      {confirm.element}
      {props.canManage && <Invite {...props} run={run} />}
      {action.message}
      <table className="adm-table adm-table--middle adm-table--stack members__table">
        <thead>
          <tr>
            <th>{t('org.members.name')}</th>
            <th>{t('org.members.email')}</th>
            <th>{t('org.members.role')}</th>
            <th>
              <span className="vx-visually-hidden">{t('org.members.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.userId}>
              <td>
                {m.displayName}
                {m.userId === props.meId && (
                  <span className="adm-muted members__me">{t('org.members.you')}</span>
                )}
              </td>
              <td className="adm-muted">{m.email}</td>
              <td>
                {props.canManage && m.userId !== props.meId ? (
                  <select
                    className="adm-input adm-input--quiet"
                    aria-label={t('org.members.roleOf', { name: m.displayName })}
                    value={m.role}
                    onChange={(e) => {
                      const role = e.target.value as Role;
                      run(async () => {
                        showRole({ userId: m.userId, role });
                        await apiFetch(`${base}/members/${m.userId}`, {
                          method: 'PATCH',
                          body: { role },
                        });
                      });
                    }}
                  >
                    {props.roles.map((r) => (
                      <option key={r} value={r} disabled={r === 'owner' && !props.isOwner}>
                        {t(`org.members.roles.${r}`)}
                      </option>
                    ))}
                  </select>
                ) : (
                  t(`org.members.roles.${m.role}`)
                )}
              </td>
              <td className="adm-table__actions">
                {(props.canManage || m.userId === props.meId) && (
                  <button
                    type="button"
                    className="adm-btn adm-btn--small adm-btn--ghost adm-btn--danger"
                    onClick={() => void remove(m)}
                  >
                    {m.userId === props.meId ? t('org.members.leave') : t('org.members.remove')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {props.canManage && props.invitations.length > 0 && (
        <section className="members__pending">
          <h2 className="adm-h2">{t('org.members.pending')}</h2>
          <ul className="adm-items" aria-label={t('org.members.pending')}>
            {props.invitations.map((i) => (
              <li key={i.id}>
                <div>
                  {i.email}
                  <span className="adm-sub">
                    {t('org.members.expires', {
                      date: fmt.dateTime(i.expiresAt, { dateOnly: true }),
                    })}
                  </span>
                </div>
                <span>{t(`org.members.roles.${i.role}`)}</span>
                <button
                  type="button"
                  className="adm-btn adm-btn--small adm-btn--ghost"
                  onClick={() =>
                    run(async () => {
                      await apiFetch(`${base}/invitations/${i.id}`, { method: 'DELETE' });
                      return t('org.members.revoked', { email: i.email });
                    })
                  }
                >
                  {t('org.members.revoke')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Invite({
  orgId,
  roles,
  isOwner,
  run,
}: {
  orgId: string;
  roles: Role[];
  isOwner: boolean;
  run: ReturnType<typeof useAction>['run'];
}) {
  const t = useT();
  const locale = useLocale();
  const upgrade = useUpgradePrompt(orgId);
  const email = useRef<HTMLInputElement>(null);
  return (
    <section aria-label={t('org.members.invite')}>
      {upgrade.element}
      <AsyncForm
        className="members__form"
        submitLabel={t('org.members.inviteSubmit')}
        onError={upgrade.show}
        onSubmit={async (f) => {
          const to = String(f.get('email'));
          await apiFetch(`/api/v1/orgs/${orgId}/invitations`, {
            body: { email: to, role: f.get('role'), locale: f.get('locale') },
          });
          // Ready for the next person, with the same role and language
          email.current!.value = '';
          run(async () => t('org.members.invited', { email: to }));
        }}
      >
        <Field label={t('org.members.inviteEmail')}>
          <input ref={email} name="email" type="email" required />
        </Field>
        <Field label={t('org.members.role')}>
          <select name="role" defaultValue="editor">
            {roles
              .filter((r) => r !== 'owner' || isOwner)
              .map((r) => (
                <option key={r} value={r}>
                  {t(`org.members.roles.${r}`)}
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
    </section>
  );
}
