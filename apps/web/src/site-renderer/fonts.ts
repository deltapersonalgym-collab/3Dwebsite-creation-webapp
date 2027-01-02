import {
  defaultLang,
  HEADING_FONTS,
  SYSTEM_FONTS,
  type FontFamily,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';

/**
 * The typefaces of the sites: which families a choice stands for, and how a page asks for them.
 *
 * A choice is a set. Its Latin family comes first, then the Japanese or Korean one, then the typeface of
 * the device that looks most like it. The files come from server/fonts: in the app piece by piece while
 * somebody writes, on a published site as one file with exactly the letters it uses.
 */

export type SystemFont = (typeof SYSTEM_FONTS)[number];
export type WebFont = Exclude<FontFamily, SystemFont>;

/**
 * A part of every address below /fonts, because browsers keep those files for good. Raise it when one of
 * them would come out different (server/fonts/library.test.ts notices).
 */
export const FONTS_VERSION = '1';

/** One family of a set, as a page uses it. */
export interface Part<F extends string = string> {
  /** A family in server/fonts/families.ts. */
  family: F;
  /** Only the Latin letters, figures and signs come from it. */
  latin?: true;
  /** Its size next to the others. Some old-style Latin is drawn small. */
  size?: number;
}
const latin = <F extends string>(family: F, size?: number) => ({
  family,
  latin: true as const,
  ...(size ? { size } : {}),
});
const all = <F extends string>(family: F) => ({ family });

interface FontSet extends Record<SiteLang, readonly Part[]> {
  /** Stands for the set in CSS and in addresses. Some authors have reserved the names of their fonts. */
  code: string;
  /** What the visitor sees until the set has arrived, and for letters it lacks. */
  like: SystemFont;
  weights: Record<SiteLang, readonly number[]>;
  /**
   * Where its kana are as wide as kanji: everywhere, or in text only, because it can set headings tight.
   * The typeface that stands in for it does the same.
   */
  wideKana?: 'everywhere' | 'text';
  /** For sets with wide Latin letters: how much wider they are than usual (letterWidth). */
  width?: number;
}

const every = (...weights: number[]) => ({ ja: weights, en: weights, ko: weights });

const SETS = {
  seed: {
    code: 'geo',
    like: 'gothic',
    wideKana: 'everywhere',
    width: 1.13,
    weights: { ja: [400, 700, 800], en: [400, 700, 800], ko: [400, 700] },
    en: [latin('geo-ja')],
    ja: [all('geo-ja')],
    ko: [all('geo-ko')],
  },
  'zen-kaku': {
    code: 'calm',
    like: 'gothic',
    wideKana: 'everywhere',
    weights: every(300, 400, 500, 700, 900),
    en: [latin('calm-la')],
    ja: [latin('calm-la'), all('calm-ja')],
    ko: [latin('calm-la'), all('clear-ko')],
  },
  noto: {
    code: 'plain',
    like: 'gothic',
    wideKana: 'text',
    weights: every(300, 400, 500, 600, 700, 900),
    en: [latin('plain-la')],
    ja: [latin('plain-la'), all('plain-ja')],
    ko: [latin('plain-la'), all('plain-ko')],
  },
  plex: {
    code: 'tech',
    like: 'gothic',
    wideKana: 'text',
    weights: every(300, 400, 500, 600, 700),
    en: [latin('tech-la')],
    ja: [latin('tech-la'), all('tech-ja')],
    ko: [latin('tech-la'), all('tech-ko')],
  },
  biz: {
    code: 'legible',
    like: 'gothic',
    width: 1.05,
    weights: every(400, 700),
    en: [latin('legible-ja', 0.95)],
    ja: [all('legible-ja')],
    ko: [latin('legible-ja', 0.95), all('plain-ko')],
  },
  shippori: {
    code: 'book',
    like: 'mincho',
    wideKana: 'text',
    width: 1.1,
    weights: {
      ja: [400, 500, 600, 700, 800],
      en: [400, 500, 600, 700, 800],
      ko: [400, 700],
    },
    en: [latin('book-la', 1.12)],
    ja: [latin('book-la', 1.12), all('book-ja')],
    ko: [latin('book-la', 1.12), all('book-ko')],
  },
  'zen-old': {
    code: 'classic',
    like: 'mincho',
    wideKana: 'everywhere',
    width: 1.05,
    weights: {
      ja: [400, 500, 600, 700, 900],
      en: [400, 500, 600, 700, 800],
      ko: [400, 700, 800],
    },
    en: [latin('classic-la')],
    ja: [latin('classic-la'), all('classic-ja')],
    ko: [latin('classic-la'), all('classic-ko')],
  },
  maru: {
    code: 'round',
    like: 'rounded',
    wideKana: 'everywhere',
    weights: {
      ja: [300, 400, 500, 700, 900],
      en: [300, 400, 500, 700, 900],
      ko: [400, 700],
    },
    en: [latin('round-la')],
    ja: [latin('round-la'), all('round-ja')],
    // The bold one lacks rare syllables
    ko: [latin('round-la'), all('round-ko'), all('clear-ko')],
  },
  dela: {
    code: 'heavy',
    like: 'gothic',
    wideKana: 'everywhere',
    width: 1.3,
    weights: every(900),
    en: [latin('heavy-ja')],
    ja: [all('heavy-ja')],
    // The Korean one lacks rare syllables and most signs
    ko: [latin('heavy-ja'), all('heavy-ko'), all('clear-ko')],
  },
  wide: {
    code: 'wide',
    like: 'gothic',
    wideKana: 'everywhere',
    width: 1.07,
    weights: every(400, 700, 800),
    en: [latin('wide-la')],
    ja: [latin('wide-la'), all('geo-ja')],
    ko: [latin('wide-la'), all('clear-ko')],
  },
} as const satisfies Record<WebFont, FontSet>;

export type FamilyId = (typeof SETS)[WebFont][SiteLang][number]['family'];
export const WEB_FONTS = Object.keys(SETS) as WebFont[];

const SETS_BY_CODE = new Map(WEB_FONTS.map((f) => [SETS[f].code as string, f]));
export const fontByCode = (code: string): WebFont | undefined => SETS_BY_CODE.get(code);

export const isWebFont = (font: FontFamily): font is WebFont => font in SETS;
export const setOf = (font: WebFont): FontSet => SETS[font];
export const forHeadingsOnly = (font: FontFamily): boolean =>
  (HEADING_FONTS as readonly string[]).includes(font);

/**
 * The language of a page and the site's own language. The name of a Japanese company looks the same on
 * its Korean and English pages.
 */
export interface PageLang {
  lang: SiteLang;
  own: SiteLang;
}
export const pageLang = (doc: SiteDocument, lang: SiteLang): PageLang => ({
  lang,
  own: defaultLang(doc),
});
/** "ko", or "ko-ja" for the Korean pages of a Japanese site. Latin letters come with every set. */
export const pageLangCode = ({ lang, own }: PageLang): string =>
  own === 'en' || own === lang ? lang : `${lang}-${own}`;
const LANGS = ['ja', 'en', 'ko'] as const;
export const PAGE_LANGS: PageLang[] = LANGS.flatMap((lang) =>
  LANGS.filter((own) => own === lang || own !== 'en').map((own) => ({ lang, own })),
);

/** The families a page asks for its letters, one after the other. */
export function partsOf(font: WebFont, { lang, own }: PageLang): Part<FamilyId>[] {
  const set = SETS[font];
  const parts: readonly Part<FamilyId>[] = set[lang];
  if (own === lang || own === 'en') return [...parts];
  const more: readonly Part<FamilyId>[] = set[own];
  return [...parts, ...more.filter((p) => !p.latin && !parts.some((q) => sameFamily(p, q)))];
}
const sameFamily = (a: Part, b: Part) => a.family === b.family && !a.latin === !b.latin;

/** CSS names of the parts. The last one is a typeface of the device in the measures of the first. */
export const partName = (font: WebFont, page: PageLang, part: number | 'device'): string =>
  `vx-${SETS[font].code}-${pageLangCode(page)}-${part === 'device' ? 'd' : part + 1}`;

const DEVICE = {
  gothic:
    "'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Noto Sans JP', 'Yu Gothic', 'Meiryo', sans-serif",
  mincho: "'Hiragino Mincho ProN', 'Noto Serif JP', 'Yu Mincho', serif",
  rounded: "'Hiragino Maru Gothic ProN', 'M PLUS Rounded 1c', 'Noto Sans JP', sans-serif",
} as const;
/**
 * 言語ごとに先に使う書体（韓国語は韓国語の字形、英語は欧文の書体を先に置く。和文の書体の韓国語・欧文の字形にしない）。
 */
const DEVICE_FIRST: Record<SiteLang, Record<SystemFont, string>> = {
  ja: { gothic: '', mincho: '', rounded: '' },
  en: {
    gothic: "system-ui, -apple-system, 'Segoe UI', 'Helvetica Neue', Arial, ",
    mincho: "Georgia, 'Times New Roman', ",
    rounded: "ui-rounded, 'SF Pro Rounded', system-ui, ",
  },
  ko: {
    gothic: "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', ",
    mincho: "'AppleMyungjo', 'Noto Serif KR', 'Batang', ",
    rounded: "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', ",
  },
};

/** The typeface of the device that a choice is or looks like. */
export function deviceStack(font: FontFamily, lang: SiteLang): string {
  const kind = isWebFont(font) ? SETS[font].like : font;
  return DEVICE_FIRST[lang][kind] + DEVICE[kind];
}

/** The value of `font-family`. */
export function fontStack(font: FontFamily, page: PageLang): string {
  const device = deviceStack(font, page.lang);
  if (!isWebFont(font)) return device;
  const parts = [...partsOf(font, page).keys(), 'device' as const];
  return `${parts.map((p) => `'${partName(font, page, p)}'`).join(', ')}, ${device}`;
}

/** What a typeface shows of itself in the list to choose from. The app cuts just these letters. */
export const SAMPLES: Record<SiteLang, string> = {
  ja: '光とかたち Aa',
  en: 'Light and form',
  ko: '빛과 형태 Aa',
};

const DEVICE_WEIGHTS = [300, 400, 500, 600, 700, 800, 900];
/** The weights a typeface has in a language, light to heavy. */
export const weightsOf = (font: FontFamily, lang: SiteLang): readonly number[] =>
  isWebFont(font) ? SETS[font].weights[lang] : DEVICE_WEIGHTS;

/** The weight that is shown for one that does not exist. Between two, the heavier. */
export function nearestWeight(weights: readonly number[], weight: number): number {
  return weights.reduce((best, w) =>
    Math.abs(w - weight) < Math.abs(best - weight) ||
    (Math.abs(w - weight) === Math.abs(best - weight) && w > best)
      ? w
      : best,
  );
}

/** Width of its bold Latin letters compared to the estimates in measure.ts. */
export const letterWidth = (font: FontFamily): number =>
  isWebFont(font) ? (setOf(font).width ?? 1) : 1;
export const setsKanaWide = (font: FontFamily, where: 'headings' | 'text'): boolean => {
  // The typefaces of the devices can set headings tight
  const wide = isWebFont(font) ? setOf(font).wideKana : 'text';
  return wide === 'everywhere' || wide === where;
};

/** The sets a site uses. */
export function webFontsOf({ theme }: SiteDocument): WebFont[] {
  const { headingFont, bodyFont } = theme.typography;
  return [...new Set([headingFont, bodyFont])].filter(isWebFont);
}

/** Address of a stylesheet with typefaces inside the app (server/fonts/library.ts). */
export const sheetAddress = (name: string): string => `/fonts/${FONTS_VERSION}/${name}`;
/** Stylesheets that make the typefaces of a page available inside the app. */
export const fontSheets = (doc: SiteDocument, lang: SiteLang): string[] =>
  webFontsOf(doc).map((font) => fontSheet(font, pageLang(doc, lang)));
export const fontSheet = (font: WebFont, page: PageLang): string =>
  sheetAddress(`${SETS[font].code}.${pageLangCode(page)}.css`);
/** The samples of all sets: regular for text, bold for headings. */
export const sampleSheet = (lang: SiteLang): string => sheetAddress(`samples.${lang}.css`);
export const sampleName = (font: WebFont): string => `vx-sample-${SETS[font].code}`;
