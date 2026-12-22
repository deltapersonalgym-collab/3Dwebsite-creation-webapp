import type { Metadata } from 'next';
import { Logo } from '@/components/Brand';
import { DocumentLink } from '@/components/DocumentLink';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { planContents } from '@/i18n/plan-text';
import { getT } from '@/i18n/server';
import { PLANS } from '@/server/billing/plans';
import { getConfig } from '@/server/config';
import { currentUser } from '@/server/http';
import { InquiryForm } from './InquiryForm';
import '../admin.css';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('sales.enterprise.title') };
}

/** Enterprise is a contract, not a checkout: what it includes and a form to ask for it. No account needed (T-104) */
export default async function EnterprisePage() {
  const user = await currentUser();
  const { t } = await getT(user);
  return (
    <div className="adm-auth">
      <header className="adm-auth__top">
        <DocumentLink href="/">
          <Logo height={20} />
        </DocumentLink>
        <LanguageSwitcher />
      </header>
      <main className="adm-auth__body adm-stack">
        <div className="adm-card adm-stack">
          <h1 className="adm-h1">{t('sales.enterprise.title')}</h1>
          <p>{t('sales.enterprise.lead')}</p>
          <InquiryForm
            retentionDays={getConfig().SALES_INQUIRY_RETENTION_DAYS}
            name={user?.displayName}
            email={user?.email}
          />
        </div>
        <section className="adm-card adm-stack" aria-labelledby="enterprise-contents">
          <h2 id="enterprise-contents" className="adm-h2">
            {t('sales.enterprise.contents')}
          </h2>
          <ul>
            {planContents(t, PLANS.enterprise).map((row) => (
              <li key={row.key}>{row.text}</li>
            ))}
          </ul>
          <p className="adm-muted">{t('sales.enterprise.contentsNote')}</p>
        </section>
      </main>
    </div>
  );
}
