import type { Page, SiteDocument } from '@mirai/site-schema';
import type { UiLocale } from '@/i18n/locales';
import { templateSheet } from '@/server/fonts';
import { SitePage } from '@/site-renderer/SitePage';
import { buildTemplate, TEMPLATE_KEYS, type TemplateKey } from '@/templates';
import { templateStill } from '@/templates/stills';
import { textsOf } from '../texts';
import { TemplateIndex } from './TemplateIndex';

/** What is written on the pages does not change between visits. */
const built = new Map<UiLocale, { key: TemplateKey; doc: SiteDocument; page: Page }[]>();

function pagesOf(locale: UiLocale) {
  let pages = built.get(locale);
  if (!pages) {
    const name = textsOf(locale).templates.company;
    pages = TEMPLATE_KEYS.map((key) => {
      const doc = buildTemplate(key, { name, lang: locale });
      const home = doc.pages[0]!;
      // More than two sections never fit into the frame
      return { key, doc, page: { ...home, sections: home.sections.slice(0, 2) } };
    });
    built.set(locale, pages);
  }
  return pages;
}

/** The names of the templates and, beside them, the first screen of the chosen one, at work. */
export async function Templates({
  locale,
  href,
}: {
  locale: UiLocale;
  href: (path: string) => string;
}) {
  const { templates } = textsOf(locale);
  const items = pagesOf(locale).map(({ key, doc, page }) => ({
    key,
    name: templates.names[key],
    about: templates.about[key],
    href: href(`/templates/${key}`),
    screen: (
      <SitePage
        ctx={{
          doc,
          page,
          lang: locale,
          mode: 'published',
          framed: true,
          sample: true,
          part: true,
          assetUrl: () => null,
          stills: () => ({ wide: templateStill(key, 'wide'), phone: templateStill(key, 'phone') }),
          pageHref: () => '#',
        }}
      />
    ),
  }));
  return (
    <section id="templates" className="home-part">
      <header className="home-part__head">
        <h2>{templates.heading}</h2>
        <p>{templates.text}</p>
      </header>
      <TemplateIndex
        items={items}
        open={templates.open}
        typefaces={await templateSheet(locale, 'all')}
      />
    </section>
  );
}
