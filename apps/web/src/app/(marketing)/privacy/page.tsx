import { LegalPage } from '@/marketing/legal/LegalPage';
import { metadataOf, placeOf } from '@/marketing/place';
import { textsOf } from '@/marketing/texts';

export const generateMetadata = () =>
  metadataOf('/privacy', (locale) => {
    const { heading, description } = textsOf(locale).legal.privacy;
    return { title: heading, description };
  });

export default async function PrivacyPage() {
  return <LegalPage place={await placeOf('/privacy')} name="privacy" />;
}
