'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AsyncForm, Field } from '@/components/Form';
import { Notice } from '@/components/Notice';
import { SettingsSection } from '@/components/Settings';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

/** Changing the password. The other devices are logged out */
export function PasswordClient({ email }: { email: string }) {
  const t = useT();
  const router = useRouter();
  /** How often it was changed: a new key empties the fields */
  const [changed, setChanged] = useState(0);
  return (
    <SettingsSection title={t('security.password.title')} help={t('security.password.lead')}>
      {changed > 0 && <Notice kind="ok">{t('security.password.done')}</Notice>}
      <AsyncForm
        key={changed}
        secondary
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
    </SettingsSection>
  );
}
