'use client';

import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';

export function CreateSiteForm({ orgId, orgSlug }: { orgId: string; orgSlug: string }) {
  const t = useT();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="vx-create"
      aria-label={t('sites.create.heading')}
      onSubmit={async (e) => {
        e.preventDefault();
        setPending(true);
        setError(null);
        try {
          const r = await apiFetch<{ site: { id: string } }>(`/api/v1/orgs/${orgId}/sites`, {
            body: { name: new FormData(e.currentTarget).get('name') },
          });
          window.location.assign(`/app/${orgSlug}/sites/${r.site.id}`);
        } catch (err) {
          setError(err instanceof ApiError ? err.message : t('common.unexpectedError'));
          setPending(false);
        }
      }}
    >
      <label className="adm-field">
        <span>{t('sites.create.name')}</span>
        <input name="name" required maxLength={100} placeholder={t('sites.create.placeholder')} />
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
  );
}
