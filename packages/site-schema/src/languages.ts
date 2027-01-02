/**
 * The languages of a site. Plain data like catalog.ts: published pages must not get the validator with it.
 */

/** Short form, for the prefix of addresses and the keys of translations. */
export const SITE_LANGS = ['ja', 'en', 'ko'] as const;
export type SiteLang = (typeof SITE_LANGS)[number];
/** Form with the region, for `lang` in HTML and for Intl. `meta.locale` holds one of these. */
export const SITE_LOCALE_TAGS = ['ja-JP', 'en-US', 'ko-KR'] as const;
export type SiteLocaleTag = (typeof SITE_LOCALE_TAGS)[number];
export const LANG_OF_TAG: Record<SiteLocaleTag, SiteLang> = {
  'ja-JP': 'ja',
  'en-US': 'en',
  'ko-KR': 'ko',
};
export const TAG_OF_LANG: Record<SiteLang, SiteLocaleTag> = {
  ja: 'ja-JP',
  en: 'en-US',
  ko: 'ko-KR',
};
