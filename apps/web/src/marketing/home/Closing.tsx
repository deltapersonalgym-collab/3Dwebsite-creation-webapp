import type { UiLocale } from '@/i18n/locales';
import { SitePage } from '@/site-renderer/SitePage';
import { closingDocument } from '../closing-document';
import { homeStill } from '../stills';
import { ClosingScene } from './ClosingScene';

export function Closing({
  locale,
  known,
  leads,
}: {
  locale: UiLocale;
  known: boolean;
  /** Addresses of the pages that the buttons lead to. */
  leads: Record<string, string>;
}) {
  const doc = closingDocument(locale, known);
  const stills = { wide: homeStill('closing-wide'), phone: homeStill('closing-phone') };
  return (
    <ClosingScene>
      <SitePage
        ctx={{
          doc,
          page: doc.pages[0]!,
          lang: locale,
          mode: 'published',
          bare: true,
          part: true,
          led: true,
          assetUrl: () => null,
          stills: () => stills,
          pageHref: (id) => leads[id] ?? '#',
        }}
      />
    </ClosingScene>
  );
}
