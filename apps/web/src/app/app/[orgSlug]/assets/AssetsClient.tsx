'use client';

import { useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';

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

const KIND_LABELS: Record<string, MessageKey> = {
  image: 'content.assets.kind.image',
  model: 'content.assets.kind.model',
  video: 'content.assets.kind.video',
  document: 'content.assets.kind.document',
  font: 'content.assets.kind.font',
};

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
  const t = useT();
  const format = useFormat();
  const fmtSize = (n: number) =>
    n > 1024 * 1024
      ? t('content.assets.list.sizeMb', {
          size: format.number(n / 1024 / 1024, {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1,
          }),
        })
      : t('content.assets.list.sizeKb', { size: format.number(Math.ceil(n / 1024)) });
  const [selected, setSelected] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const upgrade = useUpgradePrompt(orgId);
  const current = assets.find((a) => a.id === selected);

  async function open(id: string) {
    setSelected(id);
    setUsage(null);
    const r = await apiFetch<{ usage: Usage[] }>(`/api/v1/orgs/${orgId}/assets/${id}`);
    setUsage(r.usage);
  }

  return (
    <div className="adm-stack">
      {upgrade.element}
      {canUpload && (
        <div className="adm-card">
          <h2 className="adm-h2">{t('content.assets.add.heading')}</h2>
          <AsyncForm
            submitLabel={t('content.assets.add.upload')}
            onError={upgrade.show}
            onSubmit={async (f) => {
              await apiFetch(`/api/v1/orgs/${orgId}/assets`, { form: f });
              window.location.reload();
            }}
          >
            <Field label={t('content.assets.add.file')}>
              <input name="file" type="file" required />
            </Field>
            <div className="adm-row">
              <Field label={t('content.assets.add.rights')}>
                <select name="rights" defaultValue="unknown">
                  {(Object.keys(rightsLabels) as Rights[]).map((r) => (
                    <option key={r} value={r}>
                      {rightsLabels[r]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('content.assets.add.source')}>
                <input name="source" placeholder={t('content.assets.add.sourcePlaceholder')} />
              </Field>
              <Field label={t('content.assets.add.credit')}>
                <input name="credit" />
              </Field>
            </div>
            <Field label={t('content.assets.add.usageTerms')}>
              <input
                name="usageTerms"
                placeholder={t('content.assets.add.usageTermsPlaceholder')}
              />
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
          <p className="adm-muted">{t('content.assets.list.empty')}</p>
        ) : (
          <table className="adm-table">
            <thead>
              <tr>
                <th>{t('content.assets.list.colName')}</th>
                <th>{t('content.assets.list.colKind')}</th>
                <th>{t('content.assets.list.colRights')}</th>
                <th>{t('content.assets.list.colVersion')}</th>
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
                    {KIND_LABELS[a.kind] ? t(KIND_LABELS[a.kind]!) : a.kind}
                    <div className="adm-muted">
                      {fmtSize(a.size)}
                      {a.width && a.height
                        ? t('content.assets.list.dimensions', {
                            width: String(a.width),
                            height: String(a.height),
                          })
                        : ''}
                    </div>
                  </td>
                  <td>
                    <span
                      className={`adm-badge ${a.rights === 'unknown' ? 'adm-badge--warn' : a.rights === 'generic' ? '' : 'adm-badge--ok'}`}
                    >
                      {rightsLabels[a.rights]}
                    </span>
                    {a.source && (
                      <div className="adm-muted">
                        {t('content.assets.list.source', { source: a.source })}
                      </div>
                    )}
                    {a.usageTerms && (
                      <div className="adm-muted">
                        {t('content.assets.list.terms', { terms: a.usageTerms })}
                      </div>
                    )}
                  </td>
                  <td>v{a.currentVersion}</td>
                  <td>
                    <button className="adm-btn adm-btn--small" onClick={() => open(a.id)}>
                      {t('content.assets.list.usage')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {current && (
        <div className="adm-card adm-stack" aria-label={t('content.assets.detail.label')}>
          <h2 className="adm-h2">{current.name}</h2>
          <div>
            <strong>{t('content.assets.detail.usage')}</strong>
            {usage === null ? (
              <p className="adm-muted">{t('common.loading')}</p>
            ) : usage.length === 0 ? (
              <p className="adm-muted">{t('content.assets.detail.notUsed')}</p>
            ) : (
              <ul>
                {usage.map((u, i) => (
                  <li key={i}>
                    {u.siteName} / {u.pageTitle ?? t('content.assets.detail.siteWide')} /{' '}
                    {u.location}{' '}
                    {u.followsLatest ? (
                      <span className="adm-badge adm-badge--warn">
                        {t('content.assets.detail.followsLatest')}
                      </span>
                    ) : (
                      <span className="adm-badge">{t('content.assets.detail.pinned')}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {canUpload && (
            <>
              <AsyncForm
                submitLabel={t('content.assets.detail.replace')}
                onError={upgrade.show}
                onSubmit={async (f) => {
                  await apiFetch(`/api/v1/orgs/${orgId}/assets/${current.id}/versions`, {
                    form: f,
                  });
                  window.location.reload();
                }}
              >
                <Field label={t('content.assets.detail.replaceFile')}>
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
                    setError(
                      e instanceof ApiError ? e.message : t('content.assets.detail.deleteFailed'),
                    );
                  }
                }}
              >
                {t('common.delete')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
