'use client';

import { apiFetch } from '@/lib/api-client';
import { AsyncForm } from '@/components/Form';

export function AcceptInvite({ token }: { token: string }) {
  return (
    <AsyncForm
      submitLabel="参加する"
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
