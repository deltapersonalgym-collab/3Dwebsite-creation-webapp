'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

/** Changing the password. The other devices are logged out */
export function PasswordClient({ email }: { email: string }) {
  const t = useT();
  const router = useRouter();
  /** How often it was changed: a new key empties the fields */
  const [changed, setChanged] = useState(0);
  return (
    <section className="adm-card adm-stack" aria-labelledby="password">
      <h2 id="password" className="adm-h2" style={{ margin: 0 }}>
        {t('security.password.title')}
      </h2>
      {changed > 0 && (
        <div role="status" className="adm-alert adm-alert--ok">
          {t('security.password.done')}
        </div>
      )}
      <AsyncForm
        key={changed}
        submitLabel={t('security.password.submit')}
        onSubmit={async (f) => {
          await apiFetch('/api/v1/auth/password', {
            body: { currentPassword: f.get('current'), newPassword: f.get('next') },
          });
          setChanged((n) => n + 1);
          router.refresh();
        }}
      >
        {/* For password managers: which account the new password belongs to */}
        <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
        <Field label={t('security.password.current')}>
          <input name="current" type="password" autoComplete="current-password" required />
        </Field>
        <Field label={t('security.password.next')}>
          <input
            name="next"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            maxLength={200}
          />
        </Field>
      </AsyncForm>
    </section>
  );
}
