import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FamilyId } from '@/site-renderer/fonts';
import type { FaceFacts } from './css';
import { FACE_IDS, familyOf, fileOf, type FaceId } from './families';
import { FREQUENT } from './frequent';
import { loadHarfbuzz, type Cut } from './harfbuzz';
import type { FontSource } from './library';
import { fontNames, OPEN_FONT_LICENCE, renameFont } from './rename';
import { averageWidth, glyphsOf } from './sfnt';
import { charactersOf, LATIN_SLICES, slicesFor } from './slices';

/**
 * The typefaces straight from their npm packages: for development and tests, and for the script that packs
 * them for production (scripts/build-site-fonts.ts).
 */

/** The working directory is apps/web in every place where this runs. */
const inPackages = (...parts: string[]) =>
  path.join(/*turbopackIgnore: true*/ process.cwd(), 'node_modules', ...parts);

let harfbuzz: Promise<Cut> | undefined;
export const wasmFile = () => inPackages('harfbuzzjs/dist/harfbuzz-subset.wasm');

export async function plainTrueType(font: Buffer): Promise<Buffer> {
  if (font.toString('latin1', 0, 4) !== 'wOF2') return font;
  const { default: wawoff2 } = await import('wawoff2');
  return Buffer.from(await wawoff2.decompress(font));
}

/** One cut with everything the renderer can use, under a name of our own. */
export async function originalFace(face: FaceId): Promise<Buffer> {
  const source = fileOf(face);
  const file = await plainTrueType(await readFile(inPackages(source.package, source.file)));
  harfbuzz ??= readFile(wasmFile()).then(loadHarfbuzz);
  const cut = await harfbuzz;
  return cut(renameFont(file, `vx ${face}`, OPEN_FONT_LICENCE), 'all', source.axes);
}

/**
 * Running text, to see how wide it is in a typeface: article 1 of the Universal Declaration of Human
 * Rights. `LATIN_DEVICES` in css.ts has the widths of the same text.
 */
const LATIN =
  'All human beings are born free and equal in dignity and rights. They are endowed with reason and ' +
  'conscience and should act towards one another in a spirit of brotherhood.';
/** The 200 most frequent syllables. On average they are as wide as those of running text. */
const HANGUL = FREQUENT.ko[0]!.replace(/[^가-힣]/g, '');
/** Between two syllables Noto Sans KR takes another space than the one in its table of widths. */
const SPACES: Partial<Record<FamilyId, number>> = { 'plain-ko': 0.28 };

export function factsOf(face: FaceId, font: Buffer): FaceFacts {
  const glyphs = glyphsOf(font);
  const family = familyOf(face);
  const width = (text: string) => +averageWidth(font, text, glyphs).toFixed(4);
  return {
    slices: slicesFor(family, glyphs.keys()),
    latin: LATIN_SLICES.flatMap((s) => charactersOf(family, s)).filter((c) => glyphs.has(c)),
    width: width(LATIN),
    ...(glyphs.has(HANGUL.codePointAt(0)!) && {
      korean: { hangul: width(HANGUL), space: SPACES[family] ?? width(' ') },
    }),
    copyright: fontNames(font).get(0) ?? '',
  };
}

/** For development and tests: nothing has to be built, but the first use of a typeface takes longer. */
export function packageFonts(): FontSource {
  const facts = new Map<FaceId, Promise<FaceFacts>>();
  return {
    harfbuzz: () => readFile(wasmFile()),
    font: originalFace,
    facts(face) {
      const known = facts.get(face) ?? originalFace(face).then((font) => factsOf(face, font));
      facts.set(face, known);
      return known;
    },
    licences,
  };
}

/** Package, version and the complete licence of every typeface. */
export async function licences(): Promise<string> {
  const packages = [...new Set(FACE_IDS.map((face) => fileOf(face).package))].sort();
  const parts = await Promise.all(
    packages.map(async (name) => {
      const { version } = JSON.parse(await readFile(inPackages(name, 'package.json'), 'utf8')) as {
        version: string;
      };
      // The packages of Expo have a licence for their own code as well
      const text = await readFile(inPackages(name, 'LICENSE_FONT'), 'utf8').catch(() =>
        readFile(inPackages(name, 'LICENSE'), 'utf8'),
      );
      return `${name} ${version}\n\n${text.trim()}\n`;
    }),
  );
  return (
    'The typefaces of the sites are cut down versions of the following fonts, under names of our own.\n\n' +
    parts.join(`\n${'='.repeat(100)}\n\n`)
  );
}
