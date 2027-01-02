/**
 * The typefaces a site can have. Plain data like languages.ts: a page that only shows a site must not get
 * the validator with it.
 */

/** Typefaces of the visitor's own device. */
export const SYSTEM_FONTS = ['gothic', 'mincho', 'rounded'] as const;
/**
 * Typefaces that come with the site. Each stands for a set of families that belong together: one for
 * Latin, one for Japanese and one for Korean (site-renderer/fonts.ts of the app).
 */
export const TEXT_FONTS = [
  'seed',
  'zen-kaku',
  'noto',
  'plex',
  'biz',
  'shippori',
  'zen-old',
  'maru',
] as const;
/** Too heavy or too wide for paragraphs, so only headings can have them. */
export const HEADING_FONTS = ['dela', 'wide'] as const;
