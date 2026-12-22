import type { Metadata } from 'next';
import { DocumentLink } from '@/components/DocumentLink';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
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
      <section className="adm-card adm-stack" aria-labelledby="account-info">
        <h2 id="account-info" className="adm-h2" style={{ margin: 0 }}>
          {t('org.account.profile')}
        </h2>
        <dl className="forms-admin__fields">
          <dt>{t('org.account.name')}</dt>
          <dd>{user.displayName}</dd>
          <dt>{t('org.account.email')}</dt>
          <dd>{user.email}</dd>
        </dl>
      </section>
      <section className="adm-card adm-stack" aria-labelledby="account-language">
        <h2 id="account-language" className="adm-h2" style={{ margin: 0 }}>
          {t('common.language')}
        </h2>
        <p className="adm-muted" style={{ margin: 0 }}>
          {t('common.languageHint')}
        </p>
        <div>
          <LanguageSwitcher compact />
        </div>
      </section>
      <section className="adm-card adm-stack" aria-labelledby="two-factor">
        <div className="adm-row">
          <h2 id="two-factor" className="adm-h2" style={{ margin: 0 }}>
            {t('security.twoFactor.title')}
          </h2>
          <span
            className={`adm-badge ${user.twoFactorEnabled ? 'adm-badge--ok' : 'adm-badge--warn'}`}
          >
            {t(user.twoFactorEnabled ? 'security.twoFactor.on' : 'security.twoFactor.off')}
          </span>
        </div>
        <p style={{ margin: 0 }}>{t('security.twoFactor.lead')}</p>
        <DocumentLink
          className={user.twoFactorEnabled ? 'adm-btn' : 'adm-btn adm-btn--primary'}
          style={{ justifySelf: 'start' }}
          href="/app/account/two-factor"
        >
          {t(user.twoFactorEnabled ? 'security.twoFactor.manage' : 'security.twoFactor.setUp')}
        </DocumentLink>
      </section>
      <DevicesClient
        devices={devices.map((d) => ({
          ...d,
          createdAt: d.createdAt.toISOString(),
          lastSeenAt: d.lastSeenAt.toISOString(),
        }))}
      />
      <PasswordClient email={user.email} />
      <WithdrawClient plan={plan} />
    </AccountShell>
  );
}
