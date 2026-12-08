'use client';

import { apiFetch } from '@/lib/api-client';
import { AsyncForm } from '@/components/Form';
import { useT } from '@/i18n/client';

export function AcceptInvite({ token }: { token: string }) {
  const t = useT();
  return (
    <AsyncForm
      submitLabel={t('auth.invite.submit')}
      onSubmit={async () => {
        const r = await apiFetch<{ org: { slug: string } }>('/api/v1/invitations/accept', {
          body: { token },
        });
        window.location.assign(`/app/${r.org.slug}`);
      }}
    >
      <span />
    </AsyncForm>
  );
}
