import { messagesAddress } from '@/i18n/messages-address';
import {
  firstView,
  HOME_OBJECT,
  HOME_SIGNUP,
  HOME_TRY,
  homeDocument,
} from '@/marketing/home-document';
import { Stage } from '@/marketing/home/Stage';
import { metadataOf, placeOf } from '@/marketing/place';
import { PublicPage } from '@/marketing/PublicPage';
import { homeStill } from '@/marketing/stills';
import { textsOf } from '@/marketing/texts';
import { SitePage } from '@/site-renderer/SitePage';
import '@/site-renderer/site.css';
import '@/marketing/home/home.css';

export const generateMetadata = () => metadataOf('/', (locale) => textsOf(locale).meta);

export default async function HomePage() {
  const place = await placeOf('/');
  const { locale, href } = place;
  const { stage } = textsOf(locale);
  const site = homeDocument(locale);
  const first = firstView(site);
  const stills = { wide: homeStill('wide'), phone: homeStill('phone') };
  const leads: Record<string, string> = {
    [HOME_SIGNUP]: href('/signup'),
    [HOME_TRY]: href('/try'),
  };
  return (
    <PublicPage place={place} over>
      <Stage
        lang={locale}
        document={site}
        stills={stills}
        object={HOME_OBJECT}
        words={stage}
        links={{ signup: href('/signup'), try: href('/try') }}
        texts={messagesAddress(locale)}
        next="#templates"
      >
        <SitePage
          ctx={{
            doc: first,
            page: first.pages[0]!,
            lang: locale,
            mode: 'published',
            bare: true,
            assetUrl: () => null,
            stills: () => stills,
            pageHref: (id) => leads[id] ?? '#',
          }}
        />
      </Stage>
      <section id="templates" style={{ minHeight: '100vh', padding: 32 }}>
        templates
      </section>
    </PublicPage>
  );
}
