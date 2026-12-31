'use client';

import { useState } from 'react';
import { Dialog, useConfirm } from '@/components/Dialog';
import { AsyncForm, Field } from '@/components/Form';
import { SettingsSection } from '@/components/Settings';
import { useAction } from '@/components/useAction';
import { formatDateTime } from '@/i18n/format';
import { apiFetch } from '@/lib/api-client';

type Stopped = { at: string; reason: string | null } | null;

export interface OpsSite {
  id: string;
  name: string;
  /** The one that visitors are sent to comes first */
  addresses: string[];
  online: boolean;
  archivedAt: string | null;
  stopped: Stopped;
}

export interface OpsMember {
  id: string;
  name: string;
  email: string;
  role: string;
  operator: boolean;
  stopped: Stopped;
}

/** One request stops, another one with the same address lifts the stop */
interface Stop {
  path: string;
  title: string;
  text: string;
  /** Who reads the reason */
  readers: string;
  action: string;
  done: string;
}

function StopDialog({
  stop,
  onClose,
  onDone,
}: {
  stop: Stop;
  onClose: () => void;
  onDone: () => void;
}) {
  return (
    <Dialog title={stop.title} onClose={onClose}>
      <AsyncForm
        danger
        submitLabel={stop.action}
        onCancel={onClose}
        onSubmit={async (f) => {
          await apiFetch(stop.path, { body: { reason: f.get('reason') } });
          onDone();
        }}
      >
        <p className="adm-dialog__text">{stop.text}</p>
        <Field label={`停止する理由（${stop.readers}）`}>
          <textarea name="reason" rows={3} maxLength={1000} required />
        </Field>
      </AsyncForm>
    </Dialog>
  );
}

const StoppedState = ({ stopped }: { stopped: NonNullable<Stopped> }) => (
  <>
    <span className="adm-badge adm-badge--danger">停止中</span>
    <span className="adm-sub">{formatDateTime(stopped.at, 'ja')}から</span>
    <span className="adm-sub">{stopped.reason}</span>
  </>
);

/** Where a report about a site leads: what the organization has online, and who is behind it (terms of use) */
export function StopSections({
  sites,
  members,
  reload,
}: {
  sites: OpsSite[];
  members: OpsMember[];
  reload: () => Promise<unknown>;
}) {
  const { run, message } = useAction({ reload, floating: true });
  const confirm = useConfirm();
  const [stop, setStop] = useState<Stop | null>(null);

  const stopSite = (s: OpsSite) =>
    setStop({
      path: `/api/v1/ops/sites/${s.id}/suspend`,
      title: `「${s.name}」の公開を止めますか？`,
      text: 'すべてのアドレスと限定共有のリンクが、数秒で閉じます。お客様は編集や書き出しを続けられますが、公開には戻せません。',
      readers: '所有者にそのままメールで送り、管理画面にも表示します',
      action: '公開を止める',
      done: `「${s.name}」の公開を止めました。所有者に理由をメールで知らせます`,
    });
  const stopAccount = (m: OpsMember) =>
    setStop({
      path: `/api/v1/ops/accounts/${m.id}/disable`,
      title: `${m.name}（${m.email}）のアカウントを止めますか？`,
      text: 'すべての端末がログアウトし、ログインできなくなります。組織とサイトはそのままで、公開中のサイトも止まりません。',
      readers: '本人にそのままメールで送ります',
      action: 'アカウントを止める',
      done: `${m.name}のアカウントを止めました。本人に理由をメールで知らせます`,
    });

  async function lift(path: string, title: string, text: string, done: string) {
    const agreed = await confirm.ask({
      title,
      text,
      action: '解除する',
      run: () => apiFetch(path, { method: 'DELETE' }),
    });
    if (agreed) run(async () => done);
  }
  const resumeSite = (s: OpsSite) =>
    lift(
      `/api/v1/ops/sites/${s.id}/suspend`,
      `「${s.name}」の停止を解除しますか？`,
      '公開していたページがあれば、数秒でまた表示されます。所有者にメールで知らせます。',
      `「${s.name}」の停止を解除しました。所有者にメールで知らせます`,
    );
  const enableAccount = (m: OpsMember) =>
    lift(
      `/api/v1/ops/accounts/${m.id}/disable`,
      `${m.name}（${m.email}）の停止を解除しますか？`,
      'またログインできるようになります。本人にメールで知らせます。',
      `${m.name}のアカウントの停止を解除しました。本人にメールで知らせます`,
    );

  return (
    <>
      {confirm.element}
      {message}
      {stop && (
        <StopDialog
          stop={stop}
          onClose={() => setStop(null)}
          onDone={() => {
            setStop(null);
            run(async () => stop.done);
          }}
        />
      )}
      <SettingsSection title="サイト" help="規約に反するサイトは、1つずつ公開を止めます。">
        {sites.length === 0 ? (
          <p className="adm-muted">ありません</p>
        ) : (
          <table className="adm-table adm-table--stack">
            <thead>
              <tr>
                <th>サイト</th>
                <th>状態</th>
                <th>
                  <span className="vx-visually-hidden">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sites.map((s) => (
                <tr key={s.id} data-testid={`ops-site-${s.id}`}>
                  <td>
                    {s.name}
                    {s.addresses.map((address) => (
                      <a
                        key={address}
                        className="adm-sub"
                        href={address}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {address}
                      </a>
                    ))}
                  </td>
                  <td data-label="状態">
                    {s.stopped ? (
                      <StoppedState stopped={s.stopped} />
                    ) : s.online ? (
                      <span className="adm-badge adm-badge--ok">公開中</span>
                    ) : s.archivedAt ? (
                      'アーカイブ済み'
                    ) : (
                      '公開していません'
                    )}
                  </td>
                  <td className="adm-table__actions">
                    <button
                      type="button"
                      className="adm-btn adm-btn--small adm-btn--ghost"
                      onClick={() => (s.stopped ? void resumeSite(s) : stopSite(s))}
                    >
                      {s.stopped ? '停止を解除' : '公開を止める'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </SettingsSection>
      <SettingsSection
        title="メンバー"
        help="アカウントを止めても、公開中のサイトは止まりません。ほかの組織にも入っているかは、メールアドレスで探すと分かります。"
      >
        <table className="adm-table adm-table--stack">
          <thead>
            <tr>
              <th>名前</th>
              <th>役割</th>
              <th>状態</th>
              <th>
                <span className="vx-visually-hidden">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} data-testid={`ops-member-${m.id}`}>
                <td>
                  {m.name}
                  <span className="adm-sub">{m.email}</span>
                </td>
                <td data-label="役割">{m.role}</td>
                <td data-label="状態">
                  {m.stopped ? (
                    <StoppedState stopped={m.stopped} />
                  ) : m.operator ? (
                    '運営者'
                  ) : (
                    '利用できます'
                  )}
                </td>
                <td className="adm-table__actions">
                  {/* Their role has to be taken away first, on the command line */}
                  {(m.stopped || !m.operator) && (
                    <button
                      type="button"
                      className="adm-btn adm-btn--small adm-btn--ghost"
                      onClick={() => (m.stopped ? void enableAccount(m) : stopAccount(m))}
                    >
                      {m.stopped ? '停止を解除' : 'アカウントを止める'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </SettingsSection>
    </>
  );
}
