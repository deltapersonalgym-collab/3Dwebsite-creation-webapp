import type { MetadataRoute } from 'next';
import { UI_LOCALES } from '@/i18n/locales';
import { inLanguage, languageLinks, PUBLIC_PAGES } from '@/lib/public-pages';
import { getConfig } from '@/server/config';
import { TEMPLATE_KEYS } from '@/templates';

export const dynamic = 'force-dynamic';

/** Every public page in every language, each with its other languages. */
export default function sitemap(): MetadataRoute.Sitemap {
  const full = (pathname: string) => new URL(pathname, getConfig().APP_BASE_URL).href;
  return [...PUBLIC_PAGES, ...TEMPLATE_KEYS.map((key) => `/templates/${key}`)].flatMap((path) => {
    const languages = Object.fromEntries(
      Object.entries(languageLinks(path)).map(([language, address]) => [language, full(address)]),
    );
    return UI_LOCALES.map((l) => ({ url: full(inLanguage(l, path)), alternates: { languages } }));
  });
}
