import type { SiteLang } from '@mirai/site-schema';
import { SAMPLES } from '@/site-renderer/fonts';
import { FREQUENT } from './frequent';

/**
 * The pieces in which the app loads a typeface while somebody writes. A browser asks for a piece when a
 * page has one of its characters.
 *
 * - `latin`        Latin letters, figures and punctuation
 * - `signs`        the space, dashes and dots, which Japanese and Korean text takes from its own typeface
 * - `f0`, `f1`, …  the most used characters of Japanese or Korean, most frequent first (frequent.ts)
 * - `u4e`, …       what is left of a block of 256 characters, by the first digits of its codes
 * - `p2`, …        everything beyond the codes of four digits: a few hundred rare kanji
 * - `ja`, …        the few words that show the typeface in the list to choose from
 *
 * About 60 of the slices of Google Fonts are merged to 20 here and the rest follows the blocks. A page
 * then needs half as many files for about the same number of bytes, and the stylesheet stays small.
 */
export type SliceId = string;

/** Characters as ranges of codes, both ends included. */
export type Ranges = readonly (readonly [from: number, to: number])[];

export const within = (ranges: Ranges, code: number): boolean =>
  ranges.some(([from, to]) => code >= from && code <= to);

export function rangesOf(codes: Iterable<number>): Ranges {
  const sorted = [...new Set(codes)].sort((a, b) => a - b);
  const ranges: [number, number][] = [];
  for (const c of sorted) {
    const last = ranges.at(-1);
    if (last && last[1] === c - 1) last[1] = c;
    else ranges.push([c, c]);
  }
  return ranges;
}

/** The value of `unicode-range`. */
export const unicodeRange = (ranges: Ranges): string =>
  ranges
    .map(([from, to]) => `U+${from.toString(16)}${to > from ? `-${to.toString(16)}` : ''}`)
    .join();

/** From the space to the end of Latin Extended-B, and general punctuation with the currencies. */
const LATIN: Ranges = [
  [0x20, 0x24f],
  [0x2000, 0x20ff],
  [0x2122, 0x2122],
];
const SIGNS: Ranges = [
  [0x20, 0x20],
  [0xa0, 0xa0],
  [0xb7, 0xb7],
  [0x2000, 0x20ff],
  [0x2122, 0x2122],
];
export const LATIN_SLICES: readonly SliceId[] = ['latin', 'signs'];
/** Families of Latin letters have everything in one slice. */
const hasSigns = (family: string) => !family.endsWith('-la');

/** The last two letters in the name of a family say for which script it is. */
const frequentOf = (family: string): readonly string[] =>
  FREQUENT[family.slice(-2) as keyof typeof FREQUENT] ?? [];

const groups = Object.fromEntries(
  Object.entries(FREQUENT).map(([script, list]) => [
    script,
    new Map(list.flatMap((letters, i) => [...letters].map((l) => [l.codePointAt(0)!, i] as const))),
  ]),
);
const groupOf = (family: string, code: number) => groups[family.slice(-2)]?.get(code);

export function sliceOf(family: string, code: number): SliceId {
  if (within(LATIN, code)) return hasSigns(family) && within(SIGNS, code) ? 'signs' : 'latin';
  const group = groupOf(family, code);
  if (group !== undefined) return `f${group}`;
  return code > 0xffff
    ? `p${(code >> 16).toString(16)}`
    : `u${(code >> 8).toString(16).padStart(2, '0')}`;
}

/** The slices that hold these characters. */
export const slicesFor = (family: string, codes: Iterable<number>): SliceId[] =>
  inOrder(new Set([...codes].map((c) => sliceOf(family, c))));

const SLICE = /^(?:latin|signs|ja|en|ko|f(\d{1,2})|[up][\da-f]{1,2})$/;
const listed = (letters: string) => [...letters].map((l) => l.codePointAt(0)!);

/** All codes of a block or plane, or nothing for the other slices. */
function blockOf(slice: SliceId): Ranges {
  const number = parseInt(slice.slice(1), 16);
  if (/^u[\da-f]/.test(slice)) return [[number << 8, (number << 8) + 0xff]];
  if (/^p[\da-f]/.test(slice)) return [[number << 16, (number << 16) + 0xffff]];
  return [];
}

/** The characters a slice holds, whether the typeface has them or not. None if there is no such slice. */
export function charactersOf(family: string, slice: SliceId): number[] {
  const [name, group] = SLICE.exec(slice) ?? [];
  if (!name) return [];
  if (group) return listed(frequentOf(family)[Number(group)] ?? '');
  const block = blockOf(slice);
  if (!block.length && !LATIN_SLICES.includes(slice)) return listed(SAMPLES[slice as SiteLang]);
  return (block.length ? block : LATIN)
    .flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i))
    .filter((c) => sliceOf(family, c) === slice);
}

/**
 * The characters a slice answers for in a stylesheet. A block names all of its codes, also those that are
 * in the slices of frequent characters: these stand below the blocks, and the last rule counts.
 */
export function rangeOf(family: string, slice: SliceId): Ranges {
  const block = blockOf(slice);
  return block.length ? block : rangesOf(charactersOf(family, slice));
}

/** Planes and blocks first, then the frequent ones, then Latin. */
function inOrder(slices: Iterable<SliceId>): SliceId[] {
  const rank = (s: SliceId) => (LATIN_SLICES.includes(s) ? 3 : 'puf'.indexOf(s[0]!));
  const number = (s: SliceId) => parseInt(s.slice(1), s.startsWith('f') ? 10 : 16) || 0;
  return [...slices].sort((a, b) => rank(a) - rank(b) || number(a) - number(b));
}

/** What is left of some ranges without others. */
export function without(ranges: Ranges, others: Ranges): Ranges {
  return others.reduce<Ranges>(
    (left, [from, to]) =>
      left.flatMap(([a, b]): Ranges => {
        if (to < a || from > b) return [[a, b]];
        const parts: [number, number][] = [
          [a, from - 1],
          [to + 1, b],
        ];
        return parts.filter(([x, y]) => x <= y);
      }),
    ranges,
  );
}
