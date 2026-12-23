import type { Metadata } from 'next';
import { DocumentLink } from '@/components/DocumentLink';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { Row, Rows, SettingsSection } from '@/components/Settings';
import { getT } from '@/i18n/server';
import { getDb } from '@/server/db/client';
import { pageLogin } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';
import { planWithdrawal } from '@/server/services/lifecycle';
import { listSessions } from '@/server/services/sessions';
import { AccountShell } from './AccountShell';
import { DevicesClient } from './DevicesClient';
import { PasswordClient } from './PasswordClient';
import { WithdrawClient } from './WithdrawClient';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('org.account.title') };
}

/** アカウント（M08：退会）。組織に属さない画面なので、組織の画面の外に置く */
export default async function AccountPage() {
  const { user, sessionId } = await pageLogin('/app/account');
  const { t } = await getT(user);
  const [orgs, plan, devices] = await Promise.all([
    listMyOrgs(getDb(), user.id),
    planWithdrawal(getDb(), user.id),
    listSessions(getDb(), user.id, sessionId),
  ]);
  return (
    <AccountShell user={user} orgs={orgs} title={t('org.account.title')}>
      <SettingsSection title={t('org.account.profile')}>
        <Rows>
          <Row label={t('org.account.name')}>{user.displayName}</Row>
          <Row label={t('org.account.email')}>{user.email}</Row>
        </Rows>
      </SettingsSection>
      <SettingsSection title={t('common.language')} help={t('common.languageHint')}>
        <LanguageSwitcher field />
      </SettingsSection>
      <PasswordClient email={user.email} />
      <SettingsSection
        title={t('security.twoFactor.title')}
        help={t('security.twoFactor.short')}
        aside={
          <span
            className={`adm-badge ${user.twoFactorEnabled ? 'adm-badge--ok' : 'adm-badge--warn'}`}
          >
            {t(user.twoFactorEnabled ? 'security.twoFactor.on' : 'security.twoFactor.off')}
          </span>
        }
      >
        <DocumentLink
          className={user.twoFactorEnabled ? 'adm-btn' : 'adm-btn adm-btn--primary'}
          href="/app/account/two-factor"
        >
          {t(user.twoFactorEnabled ? 'security.twoFactor.manage' : 'security.twoFactor.setUp')}
        </DocumentLink>
      </SettingsSection>
      <DevicesClient
        devices={devices.map((d) => ({
          ...d,
          createdAt: d.createdAt.toISOString(),
          lastSeenAt: d.lastSeenAt.toISOString(),
        }))}
      />
      <WithdrawClient plan={plan} />
    </AccountShell>
  );
}
