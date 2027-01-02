import { metadataOf, placeOf } from '@/marketing/place';
import { PlanTable } from '@/marketing/pricing/PlanTable';
import { PublicPage } from '@/marketing/PublicPage';
import { COUNTS } from '@/marketing/pictures-document';
import { Questions } from '@/marketing/home/Questions';
import { fill, textsOf } from '@/marketing/texts';
import { hasAi } from '@/server/config';
import { TEMPLATE_KEYS } from '@/templates';
import '@/marketing/home/sections.css';
import '@/marketing/pricing/pricing.css';

export const generateMetadata = () => metadataOf('/pricing', (l) => textsOf(l).pricingPage);

export default async function PricingPage() {
  const place = await placeOf('/pricing');
  const { plans, pricingPage, faq } = textsOf(place.locale);
  const { ai: _ai, ...withoutAi } = pricingPage.questions;
  return (
    <PublicPage place={place}>
      <header className="pricing-head">
        <h1>{pricingPage.heading}</h1>
        <p>{pricingPage.text}</p>
      </header>
      <PlanTable place={place} />
      <section className="home-part home-split">
        <header className="home-split__side">
          <h2>{plans.included}</h2>
        </header>
        <ul className="pricing-all" role="list">
          {Object.entries(plans.includedItems).map(([key, text]) => (
            <li key={key}>{fill(text, { ...COUNTS, templates: TEMPLATE_KEYS.length })}</li>
          ))}
        </ul>
      </section>
      <Questions heading={faq.heading} items={hasAi() ? pricingPage.questions : withoutAi} />
    </PublicPage>
  );
}
