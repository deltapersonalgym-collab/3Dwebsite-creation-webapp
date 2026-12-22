import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { brotliDecompress } from 'node:zlib';
import type { SiteLang } from '@mirai/site-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  FONTS_VERSION,
  letterWidth,
  nearestWeight,
  PAGE_LANGS,
  partsOf,
  sampleName,
  SAMPLES,
  WEB_FONTS,
  weightsOf,
  type PageLang,
  type WebFont,
} from '@/site-renderer/fonts';
import { unbrokenWidth } from '@/site-renderer/measure';
import { cutFor, fontSheetText, weightSpans, type FaceFacts } from './css';
import { FACE_IDS, FAMILIES, familyOf, fileOf, type FaceId } from './families';
import { fileName, fontLibrary, type FontLibrary } from './library';
import { factsOf, originalFace, packageFonts } from './packages';
import { fontNames } from './rename';
import { glyphsOf, readTables } from './sfnt';
import { charactersOf, LATIN_SLICES, sliceOf } from './slices';

const unpack = promisify(brotliDecompress);
const alone = (lang: SiteLang) => ({ lang, own: lang });
const code = (letter: string) => letter.codePointAt(0)!;

const fonts = new Map<FaceId, Buffer>();
const facts = new Map<FaceId, FaceFacts>();
const glyphs = new Map<FaceId, Map<number, number>>();
let library: FontLibrary;

beforeAll(async () => {
  for (const face of FACE_IDS) {
    const font = await originalFace(face);
    fonts.set(face, font);
    facts.set(face, factsOf(face, font));
    glyphs.set(face, glyphsOf(font));
  }
  library = fontLibrary({
    ...packageFonts(),
    font: (face) => Promise.resolve(fonts.get(face)!),
    facts: (face) => Promise.resolve(facts.get(face)!),
  });
}, 120_000);

const textOf = async (name: string) => {
  const file = await library.file(name);
  return file && (await unpack(file.brotli)).toString();
};

/** Which file a browser takes for a letter: the last rule with it in the first family that has it. */
function reader(css: string, weight: number) {
  const rules = [...css.matchAll(/@font-face\{(.*?)\}/g)]
    .map(([, body]) => {
      const value = (name: string) => new RegExp(`(?:^|;)${name}:([^;]*)`).exec(body!)![1]!;
      const [light, heavy] = value('font-weight').split(' ').map(Number) as [number, number];
      const file = /url\((.*?)\)/.exec(body!)?.[1];
      return {
        family: value('font-family'),
        file,
        glyphs: glyphs.get(file?.slice(0, file.lastIndexOf('-')) as FaceId),
        applies: weight >= light && weight <= heavy,
        ranges: value('unicode-range')
          .split(',')
          .map((r) => {
            const [from, to] = r.slice(2).split('-');
            return [parseInt(from!, 16), parseInt(to ?? from!, 16)] as const;
          }),
      };
    })
    .filter((r) => r.applies && r.file);
  const families = [...new Set(rules.map((r) => r.family))].sort();
  return (letter: string | number) => {
    const c = typeof letter === 'number' ? letter : code(letter);
    for (const family of families) {
      const last = rules.findLast(
        (r) => r.family === family && r.ranges.some(([from, to]) => c >= from && c <= to),
      );
      if (last?.glyphs?.has(c)) return last.file;
    }
    return undefined;
  };
}
const sheet = (font: WebFont, page: PageLang) =>
  fontSheetText(font, page, (face) => facts.get(face)!, fileName);

describe('files of the typefaces', () => {
  it('come with copyright and licence, and without the names their authors reserved', () => {
    const reserved = /source|plex|pretendard|\binter\b|m plus|mona|nanum|naver|noto|seed/i;
    for (const [face, font] of fonts) {
      const names = fontNames(font);
      expect(names.get(0), face).toMatch(/copyright|©|\(c\)/i);
      expect(names.get(13), face).toMatch(/open font licen[cs]e/i);
      expect(names.get(14), face).toMatch(/openfontlicense\.org|scripts\.sil\.org\/OFL/);
      expect(names.get(1), face).toBe(`vx ${face}`);
      for (const [id, text] of names)
        if (![0, 13].includes(id)) expect(text, `${face}, name ${id}`).not.toMatch(reserved);
    }
  });

  it('are in packages of one exact version', () => {
    const { devDependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as {
      devDependencies: Record<string, string>;
    };
    for (const face of FACE_IDS)
      expect(devDependencies[fileOf(face).package], face).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('have the weights the sets promise', () => {
    for (const font of WEB_FONTS)
      for (const page of PAGE_LANGS) {
        // The family that carries the text of the page
        const main = partsOf(font, { ...page, own: page.lang }).find(
          (p) => !p.latin || page.lang === 'en',
        )!;
        const real = weightsOf(font, page.lang).map((w) => cutFor(main.family, w));
        expect(new Set(real).size, `${font} ${page.lang}`).toBe(weightsOf(font, page.lang).length);
        for (const face of real) expect(FACE_IDS).toContain(face);
      }
  });

  it('are as wide as headings expect', () => {
    const words = ['CONTACT', 'WORKSHOP', 'Collection', 'Architecture', 'Handmade', 'Photography'];
    const width = (face: FaceId, text: string) => {
      const table = (tag: string) => readTables(fonts.get(face)!).find((t) => t.tag === tag)!.data;
      const [hmtx, last] = [table('hmtx'), table('hhea').readUInt16BE(34) - 1];
      const units = [...text].reduce(
        (sum, l) => sum + hmtx.readUInt16BE(Math.min(glyphs.get(face)!.get(code(l))!, last) * 4),
        0,
      );
      return units / table('head').readUInt16BE(18);
    };
    for (const font of WEB_FONTS)
      for (const weight of weightsOf(font, 'en').filter((w) => w >= 400)) {
        const part = partsOf(font, alone('en'))[0]!;
        for (const word of words)
          expect(
            width(cutFor(part.family, weight), word) * (part.size ?? 1),
            `${word} in ${font} ${weight}`,
          ).toBeLessThan(1.03 * unbrokenWidth(word, 'en', 0, letterWidth(font)));
      }
  });
});

describe('slices', () => {
  it('hold every character of a typeface once', () => {
    for (const family of Object.keys(FAMILIES)) {
      const face = FACE_IDS.find((f) => familyOf(f) === family)!;
      const slices = new Set([...facts.get(face)!.slices, ...LATIN_SLICES]);
      const held = new Map<number, string>();
      const wrong: string[] = [];
      for (const slice of slices)
        for (const c of charactersOf(family, slice)) {
          if (held.has(c)) wrong.push(`${c.toString(16)} is in ${held.get(c)} and ${slice}`);
          held.set(c, slice);
        }
      for (const c of glyphs.get(face)!.keys()) {
        const control = c < 0x20 || (c >= 0x7f && c < 0xa0);
        if (!control && held.get(c) !== sliceOf(family, c)) wrong.push(`${c.toString(16)} is lost`);
      }
      expect(wrong, family).toEqual([]);
    }
  });

  it('are found by a browser for every character', () => {
    for (const [font, family] of [
      ['zen-kaku', 'calm-ja'],
      ['noto', 'plain-ja'],
      ['biz', 'legible-ja'],
    ] as const) {
      const find = reader(sheet(font, alone('ja')), 400);
      const letters = [...glyphs.get(`${family}-400`)!.keys()].filter((c) => c > 0x2fff);
      expect(letters.length).toBeGreaterThan(7000);
      expect(letters.filter((c) => find(c) !== `${family}-400-${sliceOf(family, c)}.ttf`)).toEqual(
        [],
      );
    }
  });

  it('take each character from the family it belongs to', () => {
    const japanese = reader(sheet('zen-kaku', alone('ja')), 700);
    expect(japanese('A')).toBe('calm-la-700-latin.ttf');
    expect(japanese(' ')).toBe('calm-la-700-latin.ttf');
    expect(japanese('の')).toBe('calm-ja-700-f0.ttf');
    // As wide as the Japanese letters around them
    expect(japanese('…')).toBe('calm-ja-700-signs.ttf');
    expect(japanese('—')).toBe('calm-ja-700-signs.ttf');

    const korean = reader(sheet('zen-kaku', alone('ko')), 400);
    expect(korean('A')).toBe('calm-la-400-latin.ttf');
    expect(korean('의')).toBe('clear-ko-400-f0.ttf');
    expect(korean(' ')).toBe('clear-ko-400-signs.ttf');
    expect(korean('·')).toBe('clear-ko-400-signs.ttf');

    const english = reader(sheet('zen-kaku', { lang: 'en', own: 'ja' }), 400);
    expect(english('…')).toBe('calm-la-400-latin.ttf');
    expect(english('灯')).toMatch(/^calm-ja-400-/);

    // Pretendard has kana, but the name of a Japanese company is written in one typeface
    const both = reader(sheet('zen-kaku', { lang: 'ko', own: 'ja' }), 400);
    for (const letter of '灯台デザインの') expect(both(letter)).toMatch(/^calm-ja-400-/);
    expect(both('등')).toMatch(/^clear-ko-400-/);
  });

  it('fall back where a Korean display typeface lacks a syllable', () => {
    const heavy = reader(sheet('dela', alone('ko')), 700);
    expect(heavy('한')).toMatch(/^heavy-ko-900-/);
    expect(heavy('펲')).toMatch(/^clear-ko-900-/);
    expect(heavy('→')).toMatch(/^clear-ko-900-/);
  });

  it('leave no weight between two cuts', () => {
    for (const font of WEB_FONTS)
      for (const { lang } of PAGE_LANGS) {
        const spans = weightSpans(font, lang);
        expect(spans[0]!.span[0]).toBe(1);
        expect(spans.at(-1)!.span[1]).toBe(1000);
        for (const [i, { span }] of spans.entries())
          if (i > 0) expect(span[0]).toBe(spans[i - 1]!.span[1] + 1);
        for (let w = 100; w <= 900; w += 100)
          expect(spans.find(({ span }) => w >= span[0] && w <= span[1])!.weight).toBe(
            nearestWeight(weightsOf(font, lang), w),
          );
      }
  });
});

describe('the library', () => {
  it('cuts a slice with its characters and no others', async () => {
    const file = await library.file('calm-ja-400-f0.ttf');
    const font = await unpack(file!.brotli);
    expect(file!.type).toBe('font/ttf');
    const wanted = charactersOf('calm-ja', 'f0').filter((c) => glyphs.get('calm-ja-400')!.has(c));
    expect([...glyphsOf(font).keys()]).toEqual(wanted.sort((a, b) => a - b));
    expect(fontNames(font).get(13)).toMatch(/Open Font License/);
    expect(await library.file('calm-ja-400-f0.ttf')).toBe(file);
  });

  it('has a sample of every set in every language', async () => {
    for (const lang of ['ja', 'en', 'ko'] as const) {
      const css = (await textOf(`samples.${lang}.css`))!;
      for (const font of WEB_FONTS)
        for (const weight of [400, 700]) {
          const letters = new Set<number>();
          const rules = css
            .split('\n')
            .filter((r) => r.includes(`:${sampleName(font)};`))
            .filter((r) => r.includes(weight === 400 ? 'font-weight:1 549' : ':550 1000'));
          for (const [, file] of rules.join().matchAll(/url\((.*?)\)/g)) {
            const sample = await library.file(file!);
            expect(sample!.brotli.length, file).toBeLessThan(6000);
            for (const c of glyphsOf(await unpack(sample!.brotli)).keys()) letters.add(c);
          }
          expect([...SAMPLES[lang]].filter((l) => !letters.has(code(l)))).toEqual([]);
        }
    }
  });

  it('knows no other files', async () => {
    for (const name of [
      'calm-ja-450-f0.ttf',
      'calm-ja-400-f99.ttf',
      'calm-ja-400-uzz.ttf',
      'calm-la-400-u4e.ttf',
      'calm-ja-400.ttf',
      'calm-ja-400-.ttf',
      'calm.de.css',
      'calm.ja-en.css',
      'mona.ja.css',
      'samples.ko-ja.css',
      '../manifest.json',
      'constructor',
    ])
      expect(await library.file(name), name).toBeUndefined();
  });

  it('opens a file once for many requests at a time', async () => {
    let opened = 0;
    const counting = fontLibrary({
      ...packageFonts(),
      facts: (face) => Promise.resolve(facts.get(face)!),
      font: (face) => {
        opened += 1;
        return Promise.resolve(fonts.get(face)!);
      },
    });
    const names = ['f0', 'f1', 'f2', 'signs', 'u4e', 'u5b'].map((s) => `calm-ja-700-${s}.ttf`);
    const files = await Promise.all([...names, ...names].map((n) => counting.file(n)));
    expect(files.every(Boolean)).toBe(true);
    expect(opened).toBe(1);
  });

  it('goes on after more typefaces than HarfBuzz has room for', async () => {
    for (const face of FACE_IDS) {
      const letter = [...(await library.letters(face))].at(-1)!;
      expect([...glyphsOf(await library.cut(face, [letter])).keys()], face).toEqual([letter]);
    }
  });

  it('gives out the licences of all of them', async () => {
    const text = (await textOf('licences.txt'))!;
    for (const face of FACE_IDS) expect(text).toContain(`${fileOf(face).package} `);
    const packages = new Set(FACE_IDS.map((f) => fileOf(f).package)).size;
    expect(text.match(/^PERMISSION & CONDITIONS$/gm)).toHaveLength(packages);
  });

  it('has another version when a file comes out different', async () => {
    const hash = createHash('sha256');
    for (const font of WEB_FONTS) for (const page of PAGE_LANGS) hash.update(sheet(font, page));
    for (const font of fonts.values()) hash.update(font);
    const print = `${FONTS_VERSION} ${hash.digest('hex').slice(0, 16)}`;
    // Browsers keep these files for good. If this fails, raise FONTS_VERSION and write the new value here
    expect(print).toBe('1 dd9b5eaa6b47cbda');
  });
});
