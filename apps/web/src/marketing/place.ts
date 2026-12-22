import 'server-only';
import type { Metadata } from 'next';
import { INTL_LOCALE, UI_LOCALES, type UiLocale } from '@/i18n/locales';
import { addressLocale, getUiLocale } from '@/i18n/server';
import { PRODUCT_NAME } from '@/lib/brand';
import { inLanguage, languageLinks } from '@/lib/public-pages';
import { getConfig } from '@/server/config';
import { readAuthCookie } from '@/server/http';
import { shareShot, type ShareShot } from './shots';

/** Which public page this is, and in which language. */
export interface Place {
  locale: UiLocale;
  path: string;
  /** Links stay in the language that the address names, and leave it open where the address does. */
  href(path: string): string;
  /** The visitor has logged in before. Whether that still counts is for the workspace to find out. */
  known: boolean;
}

export async function placeOf(path: string): Promise<Place> {
  const named = await addressLocale();
  return {
    locale: named ?? (await getUiLocale()),
    path,
    href: (to) => (named ? inLanguage(named, to) : to),
    known: !!(await readAuthCookie('session')),
  };
}

/** Title, addresses in the other languages and what a shared link shows. */
export async function metadataOf(
  path: string,
  words: (locale: UiLocale) => { title: string; description: string },
  picture: ShareShot = 'home',
): Promise<Metadata> {
  const { locale } = await placeOf(path);
  const { title, description } = words(locale);
  const url = inLanguage(locale, path);
  const { APP_BASE_URL, APP_ENV } = getConfig();
  const indexed = APP_ENV === 'production';
  return {
    metadataBase: new URL(APP_BASE_URL),
    title,
    description,
    alternates: { canonical: url, languages: languageLinks(path) },
    robots: { index: indexed, follow: indexed },
    openGraph: {
      type: 'website',
      siteName: PRODUCT_NAME,
      title,
      description,
      url,
      locale: INTL_LOCALE[locale].replace('-', '_'),
      alternateLocale: UI_LOCALES.filter((l) => l !== locale).map((l) =>
        INTL_LOCALE[l].replace('-', '_'),
      ),
      images: [{ ...shareShot(picture, locale), type: 'image/jpeg', alt: title }],
    },
    twitter: { card: 'summary_large_image' },
  };
}
