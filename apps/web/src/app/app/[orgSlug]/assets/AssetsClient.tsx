'use client';

import { useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';

type Rights = 'owned' | 'licensed' | 'generic' | 'unknown';
interface AssetRow {
  id: string;
  name: string;
  kind: string;
  rights: Rights;
  source: string | null;
  credit: string | null;
  usageTerms: string | null;
  currentVersion: number;
  contentType: string;
  size: number;
  width: number | null;
  height: number | null;
}
interface Usage {
  siteName: string;
  pageTitle?: string;
  location: string;
  followsLatest: boolean;
}

const KIND_LABELS: Record<string, string> = {
  image: '画像',
  model: '3Dモデル',
  video: '動画',
  document: '文書',
  font: 'フォント',
};

function fmtSize(n: number) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.ceil(n / 1024)}KB`;
}

export function AssetsClient({
  orgId,
  canUpload,
  rightsLabels,
  assets,
}: {
  orgId: string;
  canUpload: boolean;
  rightsLabels: Record<Rights, string>;
  assets: AssetRow[];
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = assets.find((a) => a.id === selected);

  async function open(id: string) {
    setSelected(id);
    setUsage(null);
    const r = await apiFetch<{ usage: Usage[] }>(`/api/v1/orgs/${orgId}/assets/${id}`);
    setUsage(r.usage);
  }

  return (
    <div className="adm-stack">
      {canUpload && (
        <div className="adm-card">
          <h2 className="adm-h2">素材を追加</h2>
          <AsyncForm
            submitLabel="アップロード"
            onSubmit={async (f) => {
              await apiFetch(`/api/v1/orgs/${orgId}/assets`, { form: f });
              window.location.reload();
            }}
          >
            <Field label="ファイル（画像・GLB・MP4・PDF・WOFF2）">
              <input name="file" type="file" required />
            </Field>
            <div className="adm-row">
              <Field label="権利">
                <select name="rights" defaultValue="unknown">
                  {(Object.keys(rightsLabels) as Rights[]).map((r) => (
                    <option key={r} value={r}>
                      {rightsLabels[r]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="出典">
                <input name="source" placeholder="例：自社撮影、○○社提供" />
              </Field>
              <Field label="クレジット表記">
                <input name="credit" />
              </Field>
            </div>
            <Field label="利用条件">
              <input name="usageTerms" placeholder="例：Web掲載のみ、2027年3月まで" />
            </Field>
          </AsyncForm>
        </div>
      )}
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      <div className="adm-card">
        {assets.length === 0 ? (
          <p className="adm-muted">素材はまだありません。</p>
        ) : (
          <table className="adm-table">
            <thead>
              <tr>
                <th>名前</th>
                <th>種類</th>
                <th>権利・出典</th>
                <th>版</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.kind === 'image' && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/v1/orgs/${orgId}/assets/${a.id}/file?v=${a.currentVersion}`}
                        alt=""
                        width={48}
                        height={48}
                        style={{
                          objectFit: 'cover',
                          borderRadius: 6,
                          verticalAlign: 'middle',
                          marginRight: 8,
                        }}
                      />
                    )}
                    {a.name}
                  </td>
                  <td>
                    {KIND_LABELS[a.kind] ?? a.kind}
                    <div className="adm-muted">
                      {fmtSize(a.size)}
                      {a.width && a.height ? `・${a.width}×${a.height}` : ''}
                    </div>
                  </td>
                  <td>
                    <span
                      className={`adm-badge ${a.rights === 'unknown' ? 'adm-badge--warn' : a.rights === 'generic' ? '' : 'adm-badge--ok'}`}
                    >
                      {rightsLabels[a.rights]}
                    </span>
                    {a.source && <div className="adm-muted">出典：{a.source}</div>}
                    {a.usageTerms && <div className="adm-muted">条件：{a.usageTerms}</div>}
                  </td>
                  <td>v{a.currentVersion}</td>
                  <td>
                    <button className="adm-btn adm-btn--small" onClick={() => open(a.id)}>
                      利用箇所・差し替え
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {current && (
        <div className="adm-card adm-stack" aria-label="素材の詳細">
          <h2 className="adm-h2">{current.name}</h2>
          <div>
            <strong>利用箇所</strong>
            {usage === null ? (
              <p className="adm-muted">読み込み中…</p>
            ) : usage.length === 0 ? (
              <p className="adm-muted">どのサイトでも使われていません。</p>
            ) : (
              <ul>
                {usage.map((u, i) => (
                  <li key={i}>
                    {u.siteName} / {u.pageTitle ?? 'サイト共通'} / {u.location}{' '}
                    {u.followsLatest ? (
                      <span className="adm-badge adm-badge--warn">差し替えで変わります</span>
                    ) : (
                      <span className="adm-badge">版を固定</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {canUpload && (
            <>
              <AsyncForm
                submitLabel="新しい版で差し替える"
                onSubmit={async (f) => {
                  await apiFetch(`/api/v1/orgs/${orgId}/assets/${current.id}/versions`, {
                    form: f,
                  });
                  window.location.reload();
                }}
              >
                <Field label="差し替えるファイル（同じ種類）">
                  <input name="file" type="file" required />
                </Field>
              </AsyncForm>
              <button
                className="adm-btn adm-btn--danger"
                onClick={async () => {
                  try {
                    await apiFetch(`/api/v1/orgs/${orgId}/assets/${current.id}`, {
                      method: 'DELETE',
                    });
                    window.location.reload();
                  } catch (e) {
                    setError(e instanceof ApiError ? e.message : '削除できませんでした');
                  }
                }}
              >
                削除
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
