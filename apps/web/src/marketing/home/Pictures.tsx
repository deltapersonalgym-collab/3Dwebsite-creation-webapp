import type { UiLocale } from '@/i18n/locales';
import { SitePage } from '@/site-renderer/SitePage';
import { picturesDocument } from '../pictures-document';
import { homeStill } from '../stills';
import { textsOf } from '../texts';
import { PictureChoice } from './PictureChoice';

/** A picture of the visitor on a phone, a laptop, in a frame and on a card, one after the other. */
export function Pictures({ locale }: { locale: UiLocale }) {
  const { pictures } = textsOf(locale);
  const doc = picturesDocument(locale);
  const page = doc.pages[0]!;
  const stills = { wide: homeStill('pictures-wide'), phone: homeStill('pictures-phone') };
  return (
    <PictureChoice words={pictures} steps={page.scene!.steps!}>
      <SitePage
        ctx={{
          doc,
          page,
          lang: locale,
          mode: 'published',
          bare: true,
          whole: true,
          part: true,
          assetUrl: () => homeStill('sample').url,
          stills: () => stills,
          pageHref: () => '#',
        }}
      />
    </PictureChoice>
  );
}
