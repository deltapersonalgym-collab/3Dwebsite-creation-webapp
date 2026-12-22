import type { Metadata } from 'next';
import { Logo } from '@/components/Brand';
import { DocumentLink } from '@/components/DocumentLink';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { PlanValue } from '@/components/PlanSummary';
import { Row, Rows } from '@/components/Settings';
import { planRows } from '@/i18n/plan-text';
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
    <>
      <header className="enterprise__top">
        <DocumentLink href="/">
          <Logo height={20} />
        </DocumentLink>
        <LanguageSwitcher compact />
      </header>
      <main className="enterprise">
        <div className="enterprise__head">
          <h1>{t('sales.enterprise.title')}</h1>
          <p>{t('sales.enterprise.lead')}</p>
        </div>
        <div className="enterprise__form">
          <InquiryForm
            retentionDays={getConfig().SALES_INQUIRY_RETENTION_DAYS}
            name={user?.displayName}
            email={user?.email}
          />
        </div>
        <section className="enterprise__contents" aria-labelledby="enterprise-contents">
          <h2 id="enterprise-contents" className="adm-h2">
            {t('sales.enterprise.contents')}
          </h2>
          <Rows amounts>
            {planRows(t, PLANS.enterprise).map((row) => (
              <Row key={row.key} label={row.name}>
                <PlanValue value={row.value} />
              </Row>
            ))}
          </Rows>
          <p className="adm-muted">{t('sales.enterprise.contentsNote')}</p>
        </section>
      </main>
    </>
  );
}
