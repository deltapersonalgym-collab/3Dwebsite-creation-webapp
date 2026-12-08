'use client';

import { useEffect, useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { apiFetch, ApiError } from '@/lib/api-client';

interface ExportView {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'expired';
  statusLabel: string;
  requestedByName: string;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  totalBytes: number;
  parts: { index: number; bytes: number; files: number }[];
  error: { code: string; message: string } | null;
}

interface DeletionStatus {
  scheduledFor: string | null;
  requestedAt: string | null;
  requestedByName: string | null;
  graceDays: number;
  blocker: { code: string; message: string } | null;
  canRequest: boolean;
}

const dateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('ja-JP', {
        dateStyle: 'long',
        timeStyle: 'short',
        timeZone: 'Asia/Tokyo',
      })
    : '';
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function SettingsClient(props: {
  org: { id: string; name: string; slug: string; requirePublishApproval: boolean };
  canManage: boolean;
  canExport: boolean;
  isOwner: boolean;
  readOnly: boolean;
  exports: ExportView[];
  deletion: DeletionStatus;
}) {
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [exports, setExports] = useState(props.exports);
  const [requireApproval, setRequireApproval] = useState(props.org.requirePublishApproval);
  const base = `/api/v1/orgs/${props.org.id}`;
  const working = exports.some((x) => x.status === 'queued' || x.status === 'running');

  // 作成中の書き出しは、終わるまで数秒ごとに状態を読み直す
  useEffect(() => {
    if (!working) return;
    const t = setInterval(async () => {
      try {
        const r = await apiFetch<{ exports: ExportView[] }>(`${base}/exports`);
        setExports(r.exports);
      } catch {
        // 次の読み直しで再試行する
      }
    }, 3000);
    return () => clearInterval(t);
  }, [working, base]);

  const run = async (fn: () => Promise<unknown>, ok: string, reload = true) => {
    try {
      await fn();
      setMessage({ kind: 'ok', text: ok });
      if (reload) window.location.reload();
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

      <section className="adm-card adm-stack" aria-labelledby="org-info">
        <h2 className="adm-h2" id="org-info">
          組織の情報
        </h2>
        {props.canManage ? (
          <AsyncForm
            submitLabel="保存する"
            onSubmit={async (data) => {
              const slug = String(data.get('slug'));
              await apiFetch(base, {
                method: 'PATCH',
                body: { name: String(data.get('name')), slug },
              });
              window.location.assign(`/app/${slug}/settings`);
            }}
          >
            <Field label="組織名">
              <input className="adm-input" name="name" defaultValue={props.org.name} required />
            </Field>
            <Field label="組織URL（/app/ の後）">
              <input className="adm-input" name="slug" defaultValue={props.org.slug} required />
            </Field>
          </AsyncForm>
        ) : (
          <p>
            {props.org.name}（/app/{props.org.slug}）
          </p>
        )}
      </section>

      <section className="adm-card adm-stack" aria-labelledby="approval">
        <h2 className="adm-h2" id="approval">
          公開の承認
        </h2>
        <p className="adm-muted">
          オンにすると、下書きは承認者の承認を受けた版だけを公開できます。承認の後に下書きを変えると、もう一度承認が必要です。依頼した本人は承認できません。前の公開版へ戻す操作は、緊急時のため承認なしでできます（履歴に残ります）。
        </p>
        <label className="adm-row">
          <input
            type="checkbox"
            data-testid="require-approval"
            checked={requireApproval}
            disabled={!props.canManage || props.readOnly}
            onChange={(e) => {
              const next = e.target.checked;
              void run(
                async () => {
                  const r = await apiFetch<{ org: { requirePublishApproval: boolean } }>(base, {
                    method: 'PATCH',
                    body: { requirePublishApproval: next },
                  });
                  setRequireApproval(r.org.requirePublishApproval);
                },
                next ? '公開に承認を必須にしました' : '公開の承認を任意にしました',
                false,
              );
            }}
          />
          <span>公開に承認を必須にする</span>
        </label>
        {!props.canManage && <p className="adm-muted">変更できるのは所有者・管理者です。</p>}
      </section>

      {props.canExport && (
        <section className="adm-card adm-stack" aria-labelledby="export">
          <h2 className="adm-h2" id="export">
            データの書き出し
          </h2>
          <p className="adm-muted">
            サイトの各版の設計データ、事業情報、素材のファイル、問い合わせの受信内容、承認と監査の履歴を
            ZIP にまとめます。大きい組織は複数の ZIP
            に分けます。完了するとメールで知らせ、7日間ダウンロードできます。問い合わせの受信内容など個人情報を含むため、取り扱いに注意してください。
          </p>
          <div className="adm-row">
            <button
              className="adm-btn adm-btn--primary"
              disabled={working}
              onClick={() =>
                run(
                  async () => {
                    await apiFetch(`${base}/exports`, { method: 'POST', body: {} });
                    const r = await apiFetch<{ exports: ExportView[] }>(`${base}/exports`);
                    setExports(r.exports);
                  },
                  '書き出しを受け付けました。完了したらメールでお知らせします',
                  false,
                )
              }
            >
              {working ? '書き出し中…' : 'データを書き出す'}
            </button>
          </div>
          {exports.length > 0 && (
            <div className="adm-scroll">
              <table className="adm-table" data-testid="exports">
                <thead>
                  <tr>
                    <th>依頼</th>
                    <th>状態</th>
                    <th>ダウンロード</th>
                  </tr>
                </thead>
                <tbody>
                  {exports.map((x) => (
                    <tr key={x.id}>
                      <td>
                        {dateTime(x.createdAt)}
                        <br />
                        <span className="adm-muted">{x.requestedByName}</span>
                      </td>
                      <td>
                        <span
                          className={`adm-badge ${
                            x.status === 'succeeded'
                              ? 'adm-badge--ok'
                              : x.status === 'failed'
                                ? 'adm-badge--danger'
                                : 'adm-badge--warn'
                          }`}
                        >
                          {x.statusLabel}
                        </span>
                        {x.error && <div className="adm-muted">{x.error.message}</div>}
                        {x.status === 'succeeded' && x.expiresAt && (
                          <div className="adm-muted">{dateTime(x.expiresAt)}まで</div>
                        )}
                      </td>
                      <td>
                        {x.status === 'succeeded' &&
                          x.parts.map((p) => (
                            <div key={p.index}>
                              <a
                                href={`${base}/exports/${x.id}/parts/${p.index}`}
                                download
                                data-testid="export-part"
                              >
                                ZIP {p.index}/{x.parts.length}（{mb(p.bytes)}）
                              </a>
                            </div>
                          ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <section className="adm-card adm-stack" aria-labelledby="deletion">
        <h2 className="adm-h2" id="deletion">
          組織の削除
        </h2>
        {props.deletion.scheduledFor ? (
          <>
            <div
              role="alert"
              className="adm-alert adm-alert--error"
              data-testid="deletion-scheduled"
            >
              {dateTime(props.deletion.scheduledFor)}に、この組織のすべてのデータを削除します（
              {props.deletion.requestedByName ?? '所有者'}さんが
              {dateTime(props.deletion.requestedAt)}
              に申請）。それまで管理画面は閲覧のみで、公開サイトは停止中です。
            </div>
            {props.isOwner ? (
              <div className="adm-row">
                <button
                  className="adm-btn adm-btn--primary"
                  onClick={() =>
                    run(
                      () => apiFetch(`${base}/deletion`, { method: 'DELETE' }),
                      '削除を取り消しました',
                    )
                  }
                >
                  削除を取り消す
                </button>
              </div>
            ) : (
              <p className="adm-muted">取り消せるのは所有者です。</p>
            )}
          </>
        ) : (
          <>
            <p className="adm-muted">
              申請から{props.deletion.graceDays}
              日後に、サイト・素材・問い合わせの受信内容・メンバー・監査履歴を含むすべてのデータを削除します。その間は閲覧のみになり、公開サイトは停止します。所有者は期限まで取り消せます。必要なデータは先に書き出してください。バックアップに残る分は運用の保持期間の後に消えます。
            </p>
            {props.deletion.blocker && (
              <div className="adm-alert adm-alert--warn">{props.deletion.blocker.message}</div>
            )}
            {props.isOwner ? (
              props.deletion.canRequest && (
                <AsyncForm
                  submitLabel="組織の削除を申請する"
                  onSubmit={async (data) => {
                    await apiFetch(`${base}/deletion`, {
                      method: 'POST',
                      body: {
                        password: String(data.get('password')),
                        confirmName: String(data.get('confirmName')),
                      },
                    });
                    window.location.reload();
                  }}
                >
                  <Field label={`確認のため組織名「${props.org.name}」を入力`}>
                    <input className="adm-input" name="confirmName" autoComplete="off" required />
                  </Field>
                  <Field label="パスワード">
                    <input
                      className="adm-input"
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      required
                    />
                  </Field>
                </AsyncForm>
              )
            ) : (
              <p className="adm-muted">削除を申請できるのは所有者です。</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
