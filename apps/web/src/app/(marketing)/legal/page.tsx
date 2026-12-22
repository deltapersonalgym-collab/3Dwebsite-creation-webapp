import { LegalPage } from '@/marketing/legal/LegalPage';
import { metadataOf, placeOf } from '@/marketing/place';
import { textsOf } from '@/marketing/texts';

export const generateMetadata = () =>
  metadataOf('/legal', (locale) => {
    const { heading, description } = textsOf(locale).legal.disclosure;
    return { title: heading, description };
  });

export default async function DisclosurePage() {
  return <LegalPage place={await placeOf('/legal')} name="disclosure" />;
}
