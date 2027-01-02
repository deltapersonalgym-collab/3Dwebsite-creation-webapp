import type { Page, SiteDocument, SiteLang } from '@mirai/site-schema';
import { renderToString } from 'react-dom/server';
import { textsOf } from '@/marketing/texts';
import { SitePage } from '@/site-renderer/SitePage';
import { buildTemplate, TEMPLATE_KEYS, type TemplateKey } from '@/templates';
import type { TemplateSheets } from '../fonts/library';
import type { PublishedBody } from './fonts';

/** How many sections of a template are seen at most where all of them stand side by side. */
const FIRST_SCREEN = 3;

/** As the app shows it. `islands` adds what the 3D writes once it runs. */
const draw = (doc: SiteDocument, page: Page, lang: SiteLang): PublishedBody => ({
  doc,
  lang,
  body: renderToString(
    <SitePage
      ctx={{
        doc,
        page,
        lang,
        mode: 'preview',
        islands: true,
        assetUrl: () => null,
        pageHref: () => '#',
      }}
    />,
  ),
});

/**
 * The texts of the built-in templates. Everybody sees the same ones, so the build cuts their typefaces
 * (scripts/build-site-fonts.ts): one stylesheet for the first screens of all, and one for each as a whole. In
 * the pieces of the studio, the first screens would take 3.7 MB in Japanese.
 */
export function templateTexts(lang: SiteLang): Record<keyof TemplateSheets, PublishedBody[]> {
  // The name they have on the public pages. In the app it is that of the organization
  const { company } = textsOf(lang).templates;
  const docs = TEMPLATE_KEYS.map((key) => buildTemplate(key, { name: company, lang }));
  const each = docs.map((doc, i) => [
    TEMPLATE_KEYS[i],
    doc.pages.map((page) => draw(doc, page, lang)),
  ]);
  return {
    all: docs.map((doc) => {
      const [home] = doc.pages as [Page];
      return draw(doc, { ...home, sections: home.sections.slice(0, FIRST_SCREEN) }, lang);
    }),
    ...(Object.fromEntries(each) as Record<TemplateKey, PublishedBody[]>),
  };
}
