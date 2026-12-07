'use client';

import { apiFetch } from '@/lib/api-client';
import { AsyncForm, Field } from '@/components/Form';

export function CreateSiteForm({ orgId, orgSlug }: { orgId: string; orgSlug: string }) {
  return (
    <div className="adm-card">
      <h2 className="adm-h2">新しいサイト</h2>
      <AsyncForm
        className="adm-row"
        submitLabel="サイトを作成"
        onSubmit={async (f) => {
          const r = await apiFetch<{ site: { id: string } }>(`/api/v1/orgs/${orgId}/sites`, {
            body: { name: f.get('name') },
          });
          window.location.assign(`/app/${orgSlug}/sites/${r.site.id}`);
        }}
      >
        <Field label="サイト名">
          <input name="name" required maxLength={100} placeholder="例：ヒカリ照明 製品サイト" />
        </Field>
      </AsyncForm>
    </div>
  );
}
