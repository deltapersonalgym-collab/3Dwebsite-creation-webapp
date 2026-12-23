import type { SiteLang } from '@mirai/site-schema';
import {
  nearestWeight,
  partName,
  partsOf,
  sampleName,
  setOf,
  WEB_FONTS,
  weightsOf,
  type FamilyId,
  type PageLang,
  type Part,
  type WebFont,
} from '@/site-renderer/fonts';
import { faceId, weightsIn, type FaceId } from './families';
import {
  charactersOf,
  LATIN_SLICES,
  rangeOf,
  rangesOf,
  sliceOf,
  unicodeRange,
  within,
  without,
  type Ranges,
  type SliceId,
} from './slices';

/** What a stylesheet needs to know about a cut. The app reads it from a list and does not open the font. */
export interface FaceFacts {
  /** The slices that are not empty, in the order of the rules. */
  slices: SliceId[];
  /** Its Latin letters, figures and signs. */
  latin: number[];
  /** Average width of Latin text, in em. */
  width: number;
  /** The same of Hangul, and of the space between two words, if this is a Korean typeface. */
  korean?: { hangul: number; space: number };
  /** Who made it, in the words of the file. */
  copyright: string;
}

/**
 * All typefaces stand on the same line: the em square of Japanese and Korean type is 0.88 above the
 * baseline and 0.12 below. So neither another typeface nor the arrival of one moves a line.
 */
export const ABOVE = 0.88;
export const BELOW = 0.12;

const percent = (n: number) => `${+(n * 100).toFixed(2)}%`;

export interface FontFace {
  family: string;
  src: string;
  /** From the lightest to the heaviest weight it answers for. */
  weights: readonly [number, number];
  size?: number;
  range?: Ranges;
}
export function fontFace({ family, src, weights, size = 1, range }: FontFace): string {
  return (
    `@font-face{font-family:${family};src:${src};font-weight:${weights.join(' ')};font-display:swap` +
    (size === 1 ? '' : `;size-adjust:${percent(size)}`) +
    // The size changes these measures too
    `;ascent-override:${percent(ABOVE / size)};descent-override:${percent(BELOW / size)};line-gap-override:0%` +
    `${range ? `;unicode-range:${unicodeRange(range)}` : ''}}`
  );
}

/** Characters that a page takes from the Latin family, where that one has them. */
const LATIN: Record<SiteLang, Ranges> = {
  // Dashes, dots and arrows in Japanese text are as wide as its letters
  ja: [
    [0x20, 0x7e],
    [0xa0, 0x24f],
    [0x2013, 0x2013],
    [0x2018, 0x2019],
    [0x201c, 0x201d],
    [0x2022, 0x2022],
    [0x20ac, 0x20ac],
    [0x2122, 0x2122],
  ],
  en: [
    [0x20, 0x24f],
    [0x2000, 0x20ff],
    [0x2122, 0x2122],
  ],
  // The space between two Korean words and the dot between two nouns belong to the Korean letters
  ko: [
    [0x21, 0x7e],
    [0xa1, 0xb6],
    [0xb8, 0x24f],
    [0x2013, 0x2014],
    [0x2018, 0x2019],
    [0x201c, 0x201d],
    [0x2022, 0x2022],
    [0x20ac, 0x20ac],
    [0x2122, 0x2122],
  ],
};
/** Kana and kanji. Korean typefaces have some of them, in a different hand than the Japanese ones. */
const JAPANESE: Ranges = [
  [0x3005, 0x3007],
  [0x3031, 0x3035],
  [0x3040, 0x30ff],
  [0x31f0, 0x31ff],
  [0x3400, 0x9fff],
  [0xf900, 0xfaff],
  [0xff66, 0xff9f],
];
/** On the Korean pages of a Japanese site they come from the Japanese family. */
const leftOut = (part: Part, page: PageLang): Ranges =>
  page.lang === 'ko' && page.own === 'ja' && part.family.endsWith('-ko') ? JAPANESE : [];

/** Whether a page takes a character from the Latin family of a set. */
export const isLatinIn = (lang: SiteLang, code: number): boolean => within(LATIN[lang], code);

/** Whether a character may come from this part, if its family has it. */
export const answersFor = (part: Part, page: PageLang, code: number): boolean =>
  (!part.latin || within(LATIN[page.lang], code)) && !within(leftOut(part, page), code);

/** The weights of a set in a language, each with everything a page may ask for that comes out as it. */
export function weightSpans(
  font: WebFont,
  lang: SiteLang,
): { weight: number; span: [number, number] }[] {
  const weights = weightsOf(font, lang);
  const from = (i: number) => (i === 0 ? 1 : Math.ceil((weights[i - 1]! + weights[i]!) / 2));
  return weights.map((weight, i) => ({
    weight,
    span: [from(i), i === weights.length - 1 ? 1000 : from(i + 1) - 1],
  }));
}
/** The cut of a family that stands for a weight of the set. */
export const cutFor = (family: FamilyId, weight: number): FaceId =>
  faceId(family, nearestWeight(weightsIn(family), weight));

/**
 * What the devices have for Latin text, with the width of running text in it (the one in packages.ts) and
 * of its space. Nearly all have Arial and Times New Roman, or fonts as wide.
 */
const LATIN_DEVICES = {
  sans: {
    space: 0.2778,
    regular: { width: 0.4483, names: ['Arial', 'ArialMT', 'Liberation Sans', 'Roboto'] },
    bold: {
      width: 0.4841,
      names: ['Arial Bold', 'Arial-BoldMT', 'Liberation Sans Bold', 'Roboto Bold'],
    },
  },
  serif: {
    space: 0.25,
    regular: {
      width: 0.4053,
      names: ['Times New Roman', 'TimesNewRomanPSMT', 'Liberation Serif', 'Noto Serif'],
    },
    bold: {
      width: 0.4339,
      names: [
        'Times New Roman Bold',
        'TimesNewRomanPS-BoldMT',
        'Liberation Serif Bold',
        'Noto Serif Bold',
      ],
    },
  },
};
/**
 * What Android and Linux, Windows, and macOS and iOS have for Hangul, and how wide a syllable is in it, in
 * all weights. A device without a serif typeface shows the other one.
 */
const KOREAN_DEVICES = {
  sans: [
    {
      width: 0.92,
      regular: ['Noto Sans CJK KR', 'NotoSansCJKkr-Regular'],
      bold: ['Noto Sans CJK KR Bold', 'NotoSansCJKkr-Bold'],
    },
    {
      width: 1,
      regular: ['Malgun Gothic', 'MalgunGothic'],
      bold: ['Malgun Gothic Bold', 'MalgunGothicBold'],
    },
    {
      width: 0.865,
      regular: ['Apple SD Gothic Neo Regular', 'AppleSDGothicNeo-Regular'],
      bold: ['Apple SD Gothic Neo Bold', 'AppleSDGothicNeo-Bold'],
    },
  ],
  serif: [
    {
      width: 0.966,
      regular: ['Noto Serif CJK KR', 'NotoSerifCJKkr-Regular'],
      bold: ['Noto Serif CJK KR Bold', 'NotoSerifCJKkr-Bold'],
    },
    { width: 1, regular: ['Batang'], bold: [] },
  ],
};
const SPACE: Ranges = [[0x20, 0x20]];
const HANGUL: Ranges = [[0xac00, 0xd7a3]];

/**
 * Typefaces of the device, stretched to the widths of the set (`facts` of its parts). They stand in until
 * those have arrived, and the lines of a text are as long then as they were before. Kana and kanji need
 * nothing: on the devices they are 1 em wide, and nearly so in the sets.
 *
 * One of them always has the space, and so every line of text finds its place (`ABOVE`) here if it finds it
 * nowhere else: browsers ask the first typeface with a space for it.
 */
export function standIns(
  font: WebFont,
  page: PageLang,
  weight: number,
  weights: readonly [number, number],
  facts: readonly FaceFacts[],
): string[] {
  const kind = setOf(font).like === 'mincho' ? 'serif' : 'sans';
  const cut = weight >= 600 ? 'bold' : 'regular';
  const sizes = partsOf(font, page).map((part) => part.size ?? 1);
  /** `wide` is the width in the set, `width` the one on the device. */
  const rule = (names: readonly string[], wide: number, width: number, range: Ranges) =>
    fontFace({
      family: partName(font, page, 'device'),
      src: names.map((name) => `local('${name}')`).join(),
      weights,
      size: +(wide / width).toFixed(4),
      range,
    });

  const { space, [cut]: latin } = LATIN_DEVICES[kind];
  const rules = [rule(latin.names, facts[0]!.width * sizes[0]!, latin.width, LATIN[page.lang])];
  const own = facts.findIndex((f) => f.korean);
  if (page.lang === 'ko' && own >= 0) {
    const korean = facts[own]!.korean!;
    rules.push(rule(latin.names, korean.space * sizes[own]!, space, SPACE));
    // A browser asks the last rule first, and the one before it if the device does not have the typeface
    const devices = [...KOREAN_DEVICES.sans, ...(kind === 'serif' ? KOREAN_DEVICES.serif : [])];
    for (const { width, regular, bold } of devices)
      rules.push(
        rule(
          cut === 'bold' ? [...bold, ...regular] : regular,
          korean.hangul * sizes[own]!,
          width,
          HANGUL,
        ),
      );
  }
  return rules;
}

/** The cuts a stylesheet speaks of. */
export const facesOf = (font: WebFont, page: PageLang): FaceId[] => [
  ...new Set(
    partsOf(font, page).flatMap((part) =>
      weightsOf(font, page.lang).map((weight) => cutFor(part.family, weight)),
    ),
  ),
];

/** The stylesheet of a set for the pages of one language in the app. */
export function fontSheetText(
  font: WebFont,
  page: PageLang,
  facts: (face: FaceId) => FaceFacts,
  address: (face: FaceId, slice: SliceId) => string,
): string {
  const parts = partsOf(font, page);
  const rules = weightSpans(font, page.lang).flatMap(({ weight, span }) =>
    standIns(
      font,
      page,
      weight,
      span,
      parts.map((part) => facts(cutFor(part.family, weight))),
    ),
  );
  const taken = new Set<number>();
  for (const [i, part] of parts.entries()) {
    const latin = (face: FaceId) =>
      facts(face).latin.filter((c) => !taken.has(c) && answersFor(part, page, c));
    const cuts = weightSpans(font, page.lang).map((w) => ({
      ...w,
      face: cutFor(part.family, w.weight),
    }));
    for (const { span, face } of cuts)
      for (const slice of part.latin ? LATIN_SLICES : facts(face).slices) {
        const range = LATIN_SLICES.includes(slice)
          ? rangesOf(latin(face).filter((c) => sliceOf(part.family, c) === slice))
          : without(rangeOf(part.family, slice), leftOut(part, page));
        if (range.length)
          rules.push(
            fontFace({
              family: partName(font, page, i),
              src: `url(${address(face, slice)})format("woff")`,
              weights: span,
              size: part.size,
              range,
            }),
          );
      }
    for (const { face } of cuts) for (const c of latin(face)) taken.add(c);
  }
  return rules.join('\n');
}

/** The sets show themselves with a regular and a bold cut. */
const SAMPLE_WEIGHTS = [
  { weight: 400, span: [1, 549] },
  { weight: 700, span: [550, 1000] },
] as const;
const samples = (lang: SiteLang) =>
  WEB_FONTS.flatMap((font) =>
    SAMPLE_WEIGHTS.flatMap(({ weight, span }) =>
      setOf(font)[lang].map((part) => ({
        font,
        part,
        span,
        face: cutFor(part.family as FamilyId, nearestWeight(weightsOf(font, lang), weight)),
      })),
    ),
  );
export const sampleFaces = (lang: SiteLang): FaceId[] => [
  ...new Set(samples(lang).map((s) => s.face)),
];

/** The stylesheet of the list to choose from. Every typeface comes with the letters of the sample only. */
export function sampleSheetText(
  lang: SiteLang,
  facts: (face: FaceId) => FaceFacts,
  address: (face: FaceId, slice: SliceId) => string,
): string {
  const page = { lang, own: lang };
  const taken = new Map<string, Set<number>>();
  return samples(lang)
    .flatMap(({ font, part, span, face }) => {
      const known = taken.get(font + span) ?? new Set();
      taken.set(font + span, known);
      const letters = charactersOf(part.family, lang).filter(
        (c) =>
          !known.has(c) &&
          answersFor(part, page, c) &&
          (facts(face).latin.includes(c) || facts(face).slices.includes(sliceOf(part.family, c))),
      );
      for (const c of letters) known.add(c);
      return letters.length
        ? [
            fontFace({
              family: sampleName(font),
              src: `url(${address(face, lang)})format("woff")`,
              weights: span,
              size: part.size,
              range: rangesOf(letters),
            }),
          ]
        : [];
    })
    .join('\n');
}
