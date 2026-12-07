'use client';

import { useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';

type Role = 'owner' | 'admin' | 'editor' | 'approver' | 'publisher' | 'viewer';

export function MembersClient(props: {
  orgId: string;
  meId: string;
  canManage: boolean;
  isOwner: boolean;
  roleLabels: Record<Role, string>;
  members: { userId: string; email: string; displayName: string; role: Role; joinedAt: string }[];
  invitations: { id: string; email: string; role: Role; expiresAt: string }[];
}) {
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const roles = (Object.keys(props.roleLabels) as Role[]).filter(
    (r) => r !== 'owner' || props.isOwner,
  );
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMessage({ kind: 'ok', text: ok });
      window.location.reload();
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof ApiError ? e.message : '失敗しました' });
    }
  };
  return (
    <div className="adm-stack">
      {message && (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`adm-alert adm-alert--${message.kind}`}
        >
          {message.text}
        </div>
      )}
      <div className="adm-card">
        <table className="adm-table">
          <thead>
            <tr>
              <th>名前</th>
              <th>メール</th>
              <th>役割</th>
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
                      aria-label={`${m.displayName}の役割`}
                      defaultValue={m.role}
                      onChange={(e) =>
                        run(
                          () =>
                            apiFetch(`/api/v1/orgs/${props.orgId}/members/${m.userId}`, {
                              method: 'PATCH',
                              body: { role: e.target.value },
                            }),
                          '役割を変更しました',
                        )
                      }
                    >
                      {(Object.keys(props.roleLabels) as Role[]).map((r) => (
                        <option key={r} value={r} disabled={r === 'owner' && !props.isOwner}>
                          {props.roleLabels[r]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    props.roleLabels[m.role]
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
                              ? 'この組織から退出しますか？'
                              : `${m.displayName} を組織から外しますか？`,
                          )
                        )
                          run(
                            () =>
                              apiFetch(`/api/v1/orgs/${props.orgId}/members/${m.userId}`, {
                                method: 'DELETE',
                              }),
                            '削除しました',
                          );
                      }}
                    >
                      {m.userId === props.meId ? '退出' : '外す'}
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
          <h2 className="adm-h2">招待</h2>
          <AsyncForm
            className="adm-row"
            submitLabel="招待メールを送る"
            onSubmit={async (f) => {
              await apiFetch(`/api/v1/orgs/${props.orgId}/invitations`, {
                body: { email: f.get('email'), role: f.get('role') },
              });
              setMessage({ kind: 'ok', text: '招待メールを送信しました' });
              window.location.reload();
            }}
          >
            <Field label="メールアドレス">
              <input name="email" type="email" required />
            </Field>
            <Field label="役割">
              <select name="role" defaultValue="editor">
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {props.roleLabels[r]}
                  </option>
                ))}
              </select>
            </Field>
          </AsyncForm>
          {props.invitations.length > 0 && (
            <ul className="adm-list" aria-label="招待中">
              {props.invitations.map((i) => (
                <li key={i.id} className="adm-row">
                  <span>{i.email}</span>
                  <span className="adm-badge">{props.roleLabels[i.role]}</span>
                  <span className="adm-muted">
                    期限 {new Date(i.expiresAt).toLocaleDateString('ja-JP')}
                  </span>
                  <button
                    className="adm-btn adm-btn--small"
                    onClick={() =>
                      run(
                        () =>
                          apiFetch(`/api/v1/orgs/${props.orgId}/invitations/${i.id}`, {
                            method: 'DELETE',
                          }),
                        '招待を取り消しました',
                      )
                    }
                  >
                    取り消す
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
