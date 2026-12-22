'use client';

import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useLocale, useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

export function CreateSiteForm({ orgId, orgSlug }: { orgId: string; orgSlug: string }) {
  const t = useT();
  const uiLocale = useLocale();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upgrade = useUpgradePrompt(orgId);
  return (
    <div className="adm-stack">
      {upgrade.element}
      <form
        className="vx-create"
        aria-label={t('sites.create.heading')}
        onSubmit={async (e) => {
          e.preventDefault();
          setPending(true);
          setError(null);
          try {
            const f = new FormData(e.currentTarget);
            const r = await apiFetch<{ site: { id: string } }>(`/api/v1/orgs/${orgId}/sites`, {
              body: { name: f.get('name'), lang: f.get('lang') },
            });
            window.location.assign(`/app/${orgSlug}/sites/${r.site.id}`);
          } catch (err) {
            if (!upgrade.show(err))
              setError(err instanceof ApiError ? err.message : t('common.unexpectedError'));
            setPending(false);
          }
        }}
      >
        <label className="adm-field">
          <span>{t('sites.create.name')}</span>
          <input name="name" required maxLength={100} placeholder={t('sites.create.placeholder')} />
        </label>
        <label className="adm-field" title={t('sites.create.langHint')}>
          <span>{t('sites.create.lang')}</span>
          <select name="lang" defaultValue={uiLocale}>
            <option value="ja" lang="ja">
              日本語
            </option>
            <option value="en" lang="en">
              English
            </option>
            <option value="ko" lang="ko">
              한국어
            </option>
          </select>
        </label>
        <button className="adm-btn adm-btn--primary" disabled={pending}>
          <Icon name="plus" size={16} />
          {pending ? t('auth.submitting') : t('sites.create.submit')}
        </button>
        {error && (
          <div role="alert" className="adm-alert adm-alert--error">
            {error}
          </div>
        )}
      </form>
    </div>
  );
}
