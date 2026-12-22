import type { Metadata } from 'next';
import { DocumentLink } from '@/components/DocumentLink';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { getT } from '@/i18n/server';
import { getDb } from '@/server/db/client';
import { pageUser } from '@/server/page-auth';
import { listMyOrgs } from '@/server/services/context';
import { planWithdrawal } from '@/server/services/lifecycle';
import { PRODUCT_NAME } from '@/lib/brand';
import { WithdrawClient } from './WithdrawClient';
import '../../admin.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('org.account.title') };
}

/** アカウント（M08：退会）。組織に属さない画面なので、組織の画面の外に置く */
export default async function AccountPage() {
  const user = await pageUser('/app/account');
  const { t } = await getT(user);
  const [orgs, plan] = await Promise.all([
    listMyOrgs(getDb(), user.id),
    planWithdrawal(getDb(), user.id),
  ]);
  const back = orgs[0] ? `/app/${orgs[0].org.slug}` : '/app';
  return (
    <div className="adm">
      <header className="adm-top">
        <DocumentLink className="adm-top__brand" href="/app">
          {PRODUCT_NAME}
        </DocumentLink>
        <nav aria-label={t('nav.mainMenu')}>
          <a href={back}>{t('org.account.back')}</a>
        </nav>
        <span className="adm-top__spacer" />
        <span className="adm-muted">{user.displayName}</span>
      </header>
      <main className="adm-main adm-stack" style={{ maxWidth: 760 }}>
        <h1 className="adm-h1">{t('org.account.title')}</h1>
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
        <WithdrawClient plan={plan} />
      </main>
    </div>
  );
}
