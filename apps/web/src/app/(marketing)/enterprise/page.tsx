import { withParts } from '@/components/withParts';
import { InquiryForm } from '@/marketing/enterprise/InquiryForm';
import { metadataOf, placeOf } from '@/marketing/place';
import { rowsOf } from '@/marketing/pricing/PlanTable';
import { PublicPage } from '@/marketing/PublicPage';
import { fill, textsOf } from '@/marketing/texts';
import { getPublicPlans } from '@/server/billing/public-plans';
import { getConfig } from '@/server/config';
import { currentUser } from '@/server/http';
import '@/marketing/pricing/pricing.css';
import '@/marketing/enterprise/enterprise.css';

export const generateMetadata = () => metadataOf('/enterprise', (l) => textsOf(l).enterprise);

/** Enterprise is a contract, not a checkout: what it includes and a form to ask for it. No account needed (T-104) */
export default async function EnterprisePage() {
  const place = await placeOf('/enterprise');
  const { enterprise, plans, footer } = textsOf(place.locale);
  const [user, all] = await Promise.all([currentUser(), getPublicPlans(place.locale)]);
  const plan = all.find((p) => p.key === 'enterprise')!;
  const { use, ...words } = enterprise.form;
  return (
    <PublicPage place={place}>
      <div className="inquiry">
        <header className="pricing-head">
          <h1>{enterprise.heading}</h1>
          <p>{enterprise.text}</p>
        </header>
        <div className="inquiry__form">
          <InquiryForm words={words} name={user?.displayName} email={user?.email}>
            {withParts(fill(use, { days: String(getConfig().SALES_INQUIRY_RETENTION_DAYS) }), {
              privacy: (
                <a className="mk-link" href={place.href('/privacy')} target="_blank">
                  {footer.privacy}
                </a>
              ),
            })}
          </InquiryForm>
        </div>
        <section className="inquiry__contents" aria-labelledby="contents">
          <h2 id="contents">{enterprise.contents}</h2>
          <dl>
            {rowsOf(plan, place.locale).map(([key, value]) => (
              <div key={key}>
                <dt>{plans.rows[key]}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p>{enterprise.contentsNote}</p>
        </section>
      </div>
    </PublicPage>
  );
}
