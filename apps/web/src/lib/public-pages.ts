/**
 * The public pages of voxigon itself, and their addresses.
 *
 * Every page has a plain address that answers in the visitor's language ("/pricing"), and one address
 * per language that always answers in that one ("/en/pricing"). Search engines, shared links and the
 * language menu use the second kind.
 *
 * proxy.ts reads this file for every request, so it stays free of server code.
 */
import { isUiLocale, UI_LOCALES, type UiLocale } from '../i18n/locales';

/**
 * The language that the address of a page names, told to the page by proxy.ts; a value sent by the client is
 * dropped there. In a request to the API: the language of the page that sends it.
 */
export const PAGE_LOCALE_HEADER = 'x-vx-locale';

/** Pages without parameters. Listed in the sitemap. */
export const PUBLIC_PAGES = [
  '/',
  '/pricing',
  '/enterprise',
  '/terms',
  '/privacy',
  '/legal',
] as const;
/** A template, open and in motion. The keys are checked by the page itself. */
const TEMPLATE_PAGE = /^\/templates\/[a-z]+$/;
const isPublicPage = (pathname: string) =>
  (PUBLIC_PAGES as readonly string[]).includes(pathname) || TEMPLATE_PAGE.test(pathname);
/** These say the same to everybody. The form for an enterprise contract is filled in for people with an account. */
export const isImpersonal = (pathname: string) =>
  isPublicPage(pathname) && pathname !== '/enterprise';
/** Screens of the app that the public pages lead to. They take the language over and keep their address. */
const ENTRIES: readonly string[] = ['/login', '/signup', '/try'];

export type LanguageAddress = {
  locale: UiLocale;
  /** The same page without the language */
  pathname: string;
  /** An entry is answered by sending the browser on to its plain address */
  kind: 'page' | 'entry';
};

/** "/en/pricing" is the page "/pricing" in English. Null for every other address. */
export function languageAddress(pathname: string): LanguageAddress | null {
  const [, locale, rest = '/'] = /^\/([a-z]{2})(\/.+)?$/.exec(pathname) ?? [];
  if (!isUiLocale(locale)) return null;
  if (isPublicPage(rest)) return { locale, pathname: rest, kind: 'page' };
  return ENTRIES.includes(rest) ? { locale, pathname: rest, kind: 'entry' } : null;
}

/** The address of a page in one language. */
export const inLanguage = (locale: UiLocale, pathname: string) =>
  `/${locale}${pathname === '/' ? '' : pathname}`;

/** For search engines: this page in every language, and the one that asks the browser. */
export const languageLinks = (pathname: string): Record<UiLocale | 'x-default', string> => ({
  ...(Object.fromEntries(UI_LOCALES.map((l) => [l, inLanguage(l, pathname)])) as Record<
    UiLocale,
    string
  >),
  'x-default': pathname,
});
