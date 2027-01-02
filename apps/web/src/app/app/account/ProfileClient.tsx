'use client';

import { AsyncForm, Field } from '@/components/Form';
import { SettingsSection } from '@/components/Settings';
import { useAction } from '@/components/useAction';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

/** The own name, which colleagues see, and the address of the account */
export function ProfileClient({ name, email }: { name: string; email: string }) {
  const t = useT();
  const { run, message } = useAction();
  return (
    <SettingsSection title={t('org.account.profile')} help={t('org.account.profileHelp')}>
      {message}
      <div className="adm-field">
        <span>{t('org.account.email')}</span>
        {email}
      </div>
      <AsyncForm
        secondary
        submitLabel={t('org.account.rename')}
        onSubmit={async (f) => {
          await apiFetch('/api/v1/auth/me', {
            method: 'PATCH',
            body: { displayName: f.get('name') },
          });
          run(async () => t('org.account.renamed'));
        }}
      >
        <Field label={t('org.account.name')}>
          <input name="name" defaultValue={name} autoComplete="name" maxLength={80} required />
        </Field>
      </AsyncForm>
    </SettingsSection>
  );
}
