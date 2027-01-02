import { MAKE_SITE } from '@/lib/brief';
import { TAKE_WORK } from '@/lib/kept-work';
import { studioTextsAddress } from '@/marketing/studio-texts';
import {
  firstView,
  HOME_OBJECT,
  HOME_SIGNUP,
  HOME_TRY,
  homeDocument,
} from '@/marketing/home-document';
import { Closing } from '@/marketing/home/Closing';
import { EditorPicture } from '@/marketing/home/EditorPicture';
import { Operations } from '@/marketing/home/Operations';
import { Pictures } from '@/marketing/home/Pictures';
import { Plans } from '@/marketing/home/Plans';
import { Publishing } from '@/marketing/home/Publishing';
import { HomeQuestions } from '@/marketing/home/Questions';
import { Stage } from '@/marketing/home/Stage';
import { Templates } from '@/marketing/home/Templates';
import { metadataOf, placeOf } from '@/marketing/place';
import { PublicPage } from '@/marketing/PublicPage';
import { homeStill } from '@/marketing/stills';
import { textsOf } from '@/marketing/texts';
import { aiForEverybody } from '@/server/billing/connection';
import { hasAi } from '@/server/config';
import { SitePage } from '@/site-renderer/SitePage';
import '@/site-renderer/site.css';
import '@/marketing/home/home.css';
import '@/marketing/home/sections.css';

export const generateMetadata = () =>
  metadataOf('/', (locale) => {
    const { meta, stage } = textsOf(locale);
    return aiForEverybody()
      ? { title: stage.brief.title, description: stage.brief.description }
      : meta;
  });

export default async function HomePage() {
  const place = await placeOf('/');
  const { locale, href, known } = place;
  const { stage } = textsOf(locale);
  const ai = hasAi();
  const offer = aiForEverybody();
  const site = homeDocument(locale, offer);
  const first = firstView(site, { lang: locale, known });
  const stills = { wide: homeStill('wide'), phone: homeStill('phone') };
  const leads: Record<string, string> = {
    [HOME_SIGNUP]: known ? '/app' : href('/signup'),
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
        leads={leads}
        studioAt={leads[HOME_TRY]!}
        goOn={known ? TAKE_WORK : href('/signup')}
        ai={ai}
        brief={offer ? { words: stage.brief, next: known ? MAKE_SITE : href('/signup') } : null}
        signedIn={known}
        texts={studioTextsAddress(locale)}
        next="#templates"
      >
        <SitePage
          ctx={{
            doc: first,
            page: first.pages[0]!,
            lang: locale,
            mode: 'published',
            bare: true,
            whole: true,
            assetUrl: () => null,
            stills: () => stills,
            pageHref: (id) => leads[id] ?? '#',
          }}
        />
      </Stage>
      <EditorPicture locale={locale} href={href} />
      <Templates locale={locale} href={href} />
      <Pictures locale={locale} />
      <Publishing locale={locale} />
      <Operations locale={locale} />
      <Plans locale={locale} href={href} />
      <HomeQuestions locale={locale} />
      <Closing locale={locale} known={known} leads={leads} />
    </PublicPage>
  );
}
