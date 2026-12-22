import { LegalPage } from '@/marketing/legal/LegalPage';
import { metadataOf, placeOf } from '@/marketing/place';
import { textsOf } from '@/marketing/texts';

export const generateMetadata = () =>
  metadataOf('/terms', (locale) => {
    const { heading, description } = textsOf(locale).legal.terms;
    return { title: heading, description };
  });

export default async function TermsPage() {
  return <LegalPage place={await placeOf('/terms')} name="terms" />;
}
