import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { SiteLang } from '@mirai/site-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { CREDITS } from '@/app/app/[orgSlug]/sites/[siteId]/studio/panels/typefaces';
import {
  FONTS_VERSION,
  fontStack,
  letterWidth,
  nearestWeight,
  PAGE_LANGS,
  partsOf,
  sampleName,
  SAMPLES,
  setOf,
  WEB_FONTS,
  weightsOf,
  type PageLang,
  type WebFont,
} from '@/site-renderer/fonts';
import { unbroken } from '@/site-renderer/measure';
import { TEMPLATE_KEYS } from '@/templates';
import { deviceRules, fontReader, fontRules, trueTypeOf } from '../../../test/font-reader';
import { cutFor, fontSheetText, sampleFaces, weightSpans, type FaceFacts } from './css';
import { FACE_IDS, FAMILIES, familyOf, fileOf, type FaceId } from './families';
import { fileName, fontLibrary, type FontLibrary, type TemplateSheets } from './library';
import { factsOf, originalFace, packageFonts, plainTrueType } from './packages';
import { fontNames } from './rename';
import { glyphsOf, readTables } from './sfnt';
import { charactersOf, LATIN_SLICES, sliceOf } from './slices';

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

const textOf = async (name: string) => (await library.file(name))?.body.toString();

const sheet = (font: WebFont, page: PageLang) =>
  fontSheetText(font, page, (face) => facts.get(face)!, fileName);
/** Which slice a browser asks for, by letter. */
const reader = (font: WebFont, page: PageLang, weight: number) =>
  fontReader(
    sheet(font, page),
    fontStack(font, page),
    weight,
    (file) => glyphs.get(file.slice(0, file.lastIndexOf('-')) as FaceId)!,
  );

/** Width of a text in em. */
function widthOf(face: FaceId, text: string): number {
  const table = (tag: string) => readTables(fonts.get(face)!).find((t) => t.tag === tag)!.data;
  const [hmtx, last] = [table('hmtx'), table('hhea').readUInt16BE(34) - 1];
  const units = [...text].reduce(
    (sum, l) => sum + hmtx.readUInt16BE(Math.min(glyphs.get(face)!.get(code(l))!, last) * 4),
    0,
  );
  return units / table('head').readUInt16BE(18);
}

/** A text as browsers set it with a piece of a typeface: its glyphs, and its width in em. */
async function setWith(face: FaceId, text: string, ...features: string[]) {
  const hb = await import('harfbuzzjs');
  const piece = await library.cut(face, [...text].map(code));
  const font = new hb.Face(new hb.Blob(new Uint8Array(piece).buffer));
  const line = new hb.Buffer();
  line.addText(text);
  line.guessSegmentProperties();
  hb.shape(
    new hb.Font(font),
    line,
    features.map((feature) => new hb.Feature(feature, 1)),
  );
  return {
    glyphs: line.getGlyphInfos().map((g) => g.codepoint),
    width: line.getGlyphPositions().reduce((sum, g) => sum + g.xAdvance, 0) / font.upem,
  };
}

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

  it('close up kana and signs by moving them, and never exchange a letter for that', async () => {
    const tight = new Set<string>();
    for (const [face, known] of glyphs) {
      const text = String.fromCodePoint(...known.keys());
      const plain = await setWith(face, text);
      const close = await setWith(face, text, 'palt', 'halt', 'chws');
      expect(close.glyphs, face).toEqual(plain.glyphs);
      if (close.width < plain.width) tight.add(familyOf(face));
    }
    // Headings ask for it in the sets that can do it
    for (const font of WEB_FONTS) {
      const { family } = partsOf(font, alone('ja')).at(-1)!;
      expect(tight.has(family), font).toBe(setOf(font).wideKana === 'text');
    }
  });

  it('are credited in the studio as they say themselves', async () => {
    const plain = (name = '') => name.replaceAll(' ', '');
    for (const [family, credits] of Object.entries(CREDITS)) {
      const faces = FACE_IDS.filter((face) => familyOf(face) === family);
      const originals = [...new Map(faces.map((face) => [fileOf(face).package, face])).values()];
      expect(credits, family).toHaveLength(originals.length);
      for (const [i, face] of originals.entries()) {
        const { package: name, file } = fileOf(face);
        const names = fontNames(await plainTrueType(readFileSync(`node_modules/${name}/${file}`)));
        expect(plain(names.get(16) ?? names.get(1)), name).toContain(plain(credits[i]!.name));
        expect(facts.get(face)!.copyright, name).toContain(credits[i]!.by);
      }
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
    for (const font of WEB_FONTS)
      for (const weight of weightsOf(font, 'en').filter((w) => w >= 400)) {
        const part = partsOf(font, alone('en'))[0]!;
        for (const word of words)
          expect(
            widthOf(cutFor(part.family, weight), word) * (part.size ?? 1),
            `${word} in ${font} ${weight}`,
          ).toBeLessThan(1.03 * unbroken(word, 'en', 0, letterWidth(font)).widest);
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
      const find = reader(font, alone('ja'), 400);
      const letters = [...glyphs.get(`${family}-400`)!.keys()].filter((c) => c > 0x2fff);
      expect(letters.length).toBeGreaterThan(7000);
      expect(letters.filter((c) => find(c) !== `${family}-400-${sliceOf(family, c)}.woff`)).toEqual(
        [],
      );
    }
  });

  it('take each character from the family it belongs to', () => {
    const japanese = reader('zen-kaku', alone('ja'), 700);
    expect(japanese('A')).toBe('calm-la-700-latin.woff');
    expect(japanese(' ')).toBe('calm-la-700-latin.woff');
    expect(japanese('の')).toBe('calm-ja-700-f0.woff');
    // As wide as the Japanese letters around them
    expect(japanese('…')).toBe('calm-ja-700-signs.woff');
    expect(japanese('—')).toBe('calm-ja-700-signs.woff');

    const korean = reader('zen-kaku', alone('ko'), 400);
    expect(korean('A')).toBe('calm-la-400-latin.woff');
    expect(korean('의')).toBe('clear-ko-400-f0.woff');
    expect(korean(' ')).toBe('clear-ko-400-signs.woff');
    expect(korean('·')).toBe('clear-ko-400-signs.woff');

    const english = reader('zen-kaku', { lang: 'en', own: 'ja' }, 400);
    expect(english('…')).toBe('calm-la-400-latin.woff');
    expect(english('灯')).toMatch(/^calm-ja-400-/);

    // Pretendard has kana, but the name of a Japanese company is written in one typeface
    const both = reader('zen-kaku', { lang: 'ko', own: 'ja' }, 400);
    for (const letter of '灯台デザインの') expect(both(letter)).toMatch(/^calm-ja-400-/);
    expect(both('등')).toMatch(/^clear-ko-400-/);
  });

  it('fall back where a Korean display typeface lacks a syllable', () => {
    const heavy = reader('dela', alone('ko'), 700);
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

describe('typefaces of the device', () => {
  /** What systems have for Korean text, with the width of a syllable, and of the space for Latin text. */
  const SYSTEMS = {
    Windows: { 'Malgun Gothic': 1, 'Malgun Gothic Bold': 1, Batang: 1 },
    macOS: { 'AppleSDGothicNeo-Regular': 0.865, 'AppleSDGothicNeo-Bold': 0.865 },
    Linux: {
      'Noto Sans CJK KR': 0.92,
      'Noto Sans CJK KR Bold': 0.92,
      'Noto Serif CJK KR': 0.966,
      'Noto Serif CJK KR Bold': 0.966,
    },
    // Only the regular cuts
    Android: { 'Noto Sans CJK KR': 0.92, 'Noto Serif CJK KR': 0.966 },
  };
  const SPACES = {
    Arial: 0.2778,
    'Arial Bold': 0.2778,
    'Times New Roman': 0.25,
    'Times New Roman Bold': 0.25,
  };

  it('make a line of Korean text as long as those of the set', async () => {
    const text = '모든 국민은 인간으로서의 존엄과 가치를 가지며 행복을 추구할 권리를 가진다';
    for (const font of WEB_FONTS) {
      const rules = deviceRules(sheet(font, alone('ko')));
      const { family, size = 1 } = partsOf(font, alone('ko')).find((part) => !part.latin)!;
      for (const { weight, span } of weightSpans(font, 'ko')) {
        // Noto Sans KR has a space of its own between syllables
        const after = (await setWith(cutFor(family, weight), text)).width * size;
        for (const [system, widths] of Object.entries(SYSTEMS)) {
          const known: Record<string, number> = { ...widths, ...SPACES };
          const width = (letter: string) => {
            const rule = rules.findLast(
              (r) =>
                r.weights[0] === span[0] &&
                r.ranges.some(([a, b]) => code(letter) >= a && code(letter) <= b) &&
                r.names.some((name) => name in known),
            )!;
            return known[rule.names.find((name) => name in known)!]! * rule.size;
          };
          const before = [...text].reduce((sum, letter) => sum + width(letter), 0);
          expect(Math.abs(before / after - 1), `${font} ${weight}, ${system}`).toBeLessThan(0.005);
        }
      }
    }
  });

  it('and those of the set put every line at the same height', () => {
    for (const font of WEB_FONTS)
      for (const page of PAGE_LANGS) {
        const css = sheet(font, page);
        for (const { above, below } of [...deviceRules(css), ...fontRules(css)]) {
          expect(above).toBeCloseTo(0.88, 3);
          expect(below).toBeCloseTo(0.12, 3);
        }
        // A browser takes the height from the first typeface with a space, also before one has arrived
        const spaces = deviceRules(css).filter((r) =>
          r.ranges.some(([a, b]) => a <= 32 && b >= 32),
        );
        expect(spaces).toHaveLength(weightsOf(font, page.lang).length);
      }
  });
});

/** Pieces of different makers and kinds, for what HarfBuzz makes of them. */
const CUTS = [
  ['calm-ja-400', 'f0'],
  ['plain-ja-700', 'signs'],
  ['clear-ko-400', 'f1'],
  ['wide-la-700', 'latin'],
] as const;

describe('the library', () => {
  it('cuts a slice with its characters and no others', async () => {
    const file = await library.file('calm-ja-400-f0.woff');
    const font = trueTypeOf(file!.body);
    expect(file!.type).toBe('font/woff');
    const wanted = charactersOf('calm-ja', 'f0').filter((c) => glyphs.get('calm-ja-400')!.has(c));
    expect([...glyphsOf(font).keys()]).toEqual(wanted.sort((a, b) => a - b));
    expect(fontNames(font).get(13)).toMatch(/Open Font License/);
    // Nothing is lost on the way to the browser
    expect(readTables(font)).toEqual(readTables(await library.cut('calm-ja-400', wanted)));
    expect(await library.file('calm-ja-400-f0.woff')).toBe(file);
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
            expect(sample!.body.length, file).toBeLessThan(6000);
            for (const c of glyphsOf(trueTypeOf(sample!.body)).keys()) letters.add(c);
          }
          expect([...SAMPLES[lang]].filter((l) => !letters.has(code(l)))).toEqual([]);
        }
    }
  });

  it('takes what the build has cut', async () => {
    const sheet = 'templates-0123456789abcdef.css';
    const sheets = Object.fromEntries(['all', ...TEMPLATE_KEYS].map((key) => [key, sheet]));
    const letters = `${'0123456789abcdef'.repeat(4)}.woff2`;
    const packed = fontLibrary({
      ...packageFonts(),
      facts: (face) => Promise.resolve(facts.get(face)!),
      font: () => Promise.reject(new Error('A list must not open whole typefaces')),
      ready: (name) =>
        name.startsWith('templates-f')
          ? Promise.reject(Object.assign(new Error(name), { code: 'ENOENT' }))
          : Promise.resolve(Buffer.from(name)),
      templates: { ja: sheets, en: sheets, ko: sheets } as Record<SiteLang, TemplateSheets>,
    });
    const made = (['ja', 'en', 'ko'] as const).flatMap((lang) =>
      sampleFaces(lang).map((face) => fileName(face, lang)),
    );
    for (const name of [...made, sheet, letters])
      expect((await packed.file(name))!.body.toString()).toBe(name);
    expect((await packed.file(sheet))!.type).toBe('text/css; charset=utf-8');
    expect((await packed.file(letters))!.type).toBe('font/woff2');
    expect(packed.templateSheet('ja', 'shop')).toBe(sheet);

    // The one of another version. Without a build there are none, and every template brings its own
    expect(await packed.file(`templates-${'f'.repeat(16)}.css`)).toBeUndefined();
    expect(await library.file(letters)).toBeUndefined();
    expect(library.templateSheet('ja', 'all')).toBeUndefined();
  });

  it('knows no other files', async () => {
    for (const name of [
      'calm-ja-450-f0.woff',
      'calm-ja-400-f99.woff',
      'calm-ja-400-uzz.woff',
      'calm-la-400-u4e.woff',
      'calm-ja-400.woff',
      'calm-ja-400-.woff',
      // The samples are regular or bold
      'calm-ja-300-ja.woff',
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
    const names = ['f0', 'f1', 'f2', 'signs', 'u4e', 'u5b'].map((s) => `calm-ja-700-${s}.woff`);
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
    for (const [face, slice] of CUTS)
      hash.update(await library.cut(face, charactersOf(familyOf(face), slice)));
    const print = `${FONTS_VERSION} ${hash.digest('hex').slice(0, 16)}`;
    // Browsers keep these files for good. If this fails, raise FONTS_VERSION and write the new value here
    expect(print).toBe('1 88ee14f402202907');
  });
});
