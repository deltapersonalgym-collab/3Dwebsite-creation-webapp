'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAction } from '@/components/useAction';
import { useData, Waiting } from '@/components/useData';
import { useT } from '@/i18n/client';
import type { Translate } from '@/i18n/t';
import { apiFetch } from '@/lib/api-client';
import type { Editing, FormInfo, Settings } from './types';

interface DocumentAsset {
  asset: { id: string; name: string };
}

/** The draft and the published pages can have a form of the same name, each with its own document */
export const documentLabel = (t: Translate, f: FormInfo) =>
  t(f.onlineOnly ? 'content.forms.settings.documentOnline' : 'content.forms.settings.document', {
    heading: f.heading,
  });

/** Which file people get who ask for one. A choice is saved as it is made */
export function SentDocuments({
  orgId,
  assetsHref,
  forms,
  ...editing
}: Editing & { orgId: string; assetsHref: string; forms: FormInfo[] }) {
  const t = useT();
  const files = useData<{ assets: DocumentAsset[] }>(`/api/v1/orgs/${orgId}/assets?kind=document`);
  return (
    <>
      {forms.map((f) => (
        <DocumentField key={f.sectionId} form={f} files={files.data?.assets ?? []} {...editing} />
      ))}
      {files.failed !== null && <Waiting on={[files]} />}
      {files.data?.assets.length === 0 && (
        <p className="adm-sub">
          {t('content.forms.settings.noDocsBefore')}
          <Link href={assetsHref}>{t('content.forms.settings.noDocsLink')}</Link>
          {t('content.forms.settings.noDocsAfter')}
        </p>
      )}
    </>
  );
}

function DocumentField({
  base,
  settings,
  onChange,
  reload,
  form: f,
  files,
}: Editing & { form: FormInfo; files: DocumentAsset[] }) {
  const t = useT();
  const { run, pending, message } = useAction({ reload });
  // What was chosen a moment ago, until the server has saved it
  const [chosen, setChosen] = useState<string | null>(null);
  const current = settings.documents.find((d) => d.sectionId === f.sectionId);
  const id = `doc-${f.sectionId}`;

  const choose = (assetId: string) => {
    setChosen(assetId);
    run(async () => {
      try {
        const others = settings.documents.filter(
          (d) =>
            d.sectionId !== f.sectionId && settings.forms.some((x) => x.sectionId === d.sectionId),
        );
        const r = await apiFetch<{ settings: Settings }>(`${base}/forms`, {
          method: 'PUT',
          body: {
            documents: Object.fromEntries([
              ...others.map((d) => [d.sectionId, d.assetId]),
              [f.sectionId, assetId || null],
            ]),
          },
        });
        onChange(r.settings);
      } finally {
        setChosen(null);
      }
      return assetId
        ? t('content.forms.notice.documentSaved')
        : t('content.forms.notice.documentOff');
    });
  };

  return (
    <div className="adm-field">
      <label htmlFor={id}>{documentLabel(t, f)}</label>
      <select
        id={id}
        value={chosen ?? current?.assetId ?? ''}
        disabled={pending}
        onChange={(e) => choose(e.target.value)}
      >
        <option value="">{t('content.forms.settings.noDocument')}</option>
        {current && !files.some((a) => a.asset.id === current.assetId) && (
          <option value={current.assetId}>
            {current.filename || t('content.forms.settings.loadingFile')}
          </option>
        )}
        {files.map((a) => (
          <option key={a.asset.id} value={a.asset.id}>
            {a.asset.name}
          </option>
        ))}
      </select>
      {current && (
        <span className={current.missing ? 'adm-sub adm-field__error' : 'adm-sub'}>
          {current.missing
            ? t('content.forms.settings.missing')
            : t('content.forms.settings.sending', { version: String(current.version) })}
          {current.latestVersion !== null && (
            <>
              {' '}
              {t('content.forms.settings.newVersion', {
                version: String(current.latestVersion),
              })}{' '}
              <button
                type="button"
                className="adm-link"
                disabled={pending}
                onClick={() =>
                  run(async () => {
                    const r = await apiFetch<{ settings: Settings }>(
                      `${base}/forms/documents/${f.sectionId}/refresh`,
                      { method: 'POST' },
                    );
                    onChange(r.settings);
                    return t('content.forms.notice.documentRefreshed');
                  })
                }
              >
                {t('content.forms.settings.sendLatest')}
              </button>
            </>
          )}
        </span>
      )}
      {!f.hasRequiredEmail && (
        <span className="adm-sub">{t('content.forms.settings.noRequiredEmail')}</span>
      )}
      {message}
    </div>
  );
}
