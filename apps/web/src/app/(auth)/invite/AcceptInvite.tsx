'use client';

import { AsyncForm } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { withNext } from '@/lib/safe-next';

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
      {null}
    </AsyncForm>
  );
}

/** The invitation went to another address than the one of this account */
export function OtherAccount({ here }: { here: string }) {
  const t = useT();
  return (
    <AsyncForm
      submitLabel={t('auth.invite.switchAccount')}
      onSubmit={async () => {
        await apiFetch('/api/v1/auth/logout', { body: {} });
        window.location.assign(withNext('/login', here));
      }}
    >
      {null}
    </AsyncForm>
  );
}
