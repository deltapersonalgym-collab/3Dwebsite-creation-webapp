import { readFileSync } from 'node:fs';
import {
  applyOps,
  createStarterDocument,
  localizeDocument,
  siteLangs,
  sourceHash,
  translatableFields,
  type SiteDocument,
} from '@mirai/site-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { decompress } from 'wawoff2';
import { fontStack, isWebFont, pageLang, WEB_FONTS, type WebFont } from '@/site-renderer/fonts';
import { buildTemplate, TEMPLATE_KEYS } from '@/templates';
import { fontReader, fontRules } from '../../../test/font-reader';
import { fontLibrary, type FontLibrary } from '../fonts/library';
import { packageFonts } from '../fonts/packages';
import { fontNames } from '../fonts/rename';
import { featuresOf, glyphsOf } from '../fonts/sfnt';
import {
  fontsForAll,
  publishFonts,
  rangesAround,
  runsOf,
  split,
  TYPE_RULES,
  type PublishedBody,
  type SaveFont,
} from './fonts';
import { pageHtml, renderPageBody, renderPublishedPage } from './render';
import { templateTexts } from './template-fonts';

const runtime = { script: '/s.js', styles: ['/s.css'], vendorBase: '/v/' };
const assets = { url: () => null, illustrative: () => false };
const LANGS = ['ja', 'en', 'ko'] as const;
const NAMES = { ja: '灯台デザイン', en: 'Lighthouse', ko: '등대 디자인' };

let library: FontLibrary;
beforeAll(() => {
  library = fontLibrary(packageFonts());
});

/** The pages of a site in all of its languages. */
function bodies(doc: SiteDocument): PublishedBody[] {
  const publishedLangs = siteLangs(doc, true);
  return publishedLangs.flatMap((lang) => {
    const localized = localizeDocument(doc, lang);
    return localized.pages.map((page) => ({
      doc: localized,
      lang,
      body: renderPageBody({ doc: localized, page, assets, runtime, lang, publishedLangs }),
    }));
  });
}
/** Reads the texts of a page like a browser, and says from which file each letter comes. */
function* lettersOf(
  { doc, lang, body }: PublishedBody,
  css: string,
  files: Map<string, { has(code: number): boolean }>,
) {
  const { headingFont, bodyFont, headingWeight = 700 } = doc.theme.typography;
  const readers = new Map<string, ReturnType<typeof fontReader>>();
  const readerOf = (font: WebFont, weight: number) => {
    const known = readers.get(font + weight);
    if (known) return known;
    const stack = fontStack(font, pageLang(doc, lang));
    const reader = fontReader(css, stack, weight, (file) => files.get(file)!);
    readers.set(font + weight, reader);
    return reader;
  };
  for (const run of runsOf(body)) {
    const font = run.font === 'heading' ? headingFont : bodyFont;
    if (run.font === 'device' || !isWebFont(font)) continue;
    const weights = [run.weight === 'theme' ? headingWeight : run.weight, run.phone ?? []];
    for (const weight of weights.flat()) {
      const read = readerOf(font, weight);
      // A line break is not a letter
      for (const letter of run.text.replaceAll('\n', ''))
        yield { letter, file: read(letter), first: run.first && weight !== run.phone };
    }
  }
}
/** Signs that none of the families has. They come from the device. */
const FROM_THE_DEVICE = { ja: /^[〒→℃㎡①-⑳]*$/, en: /^：?$/, ko: /^[〒→℃㎡①-⑳]*$/ };
/** Keeps the files of a site. */
function shelf() {
  const files = new Map<string, Buffer>();
  const save: SaveFont = async (name, make) => {
    if (!files.has(name)) files.set(name, await make());
    return name;
  };
  const letters = async () => {
    const all = new Map<string, Map<number, number>>();
    for (const [name, file] of files) all.set(name, glyphsOf(Buffer.from(await decompress(file))));
    return all;
  };
  return { files, save, letters };
}
const set = (doc: SiteDocument, typography: Partial<SiteDocument['theme']['typography']>) => {
  Object.assign(doc.theme.typography, typography);
  return doc;
};

describe('what site.css says about type', () => {
  it('is what the texts of a page are read with', () => {
    const css = readFileSync('src/site-renderer/site.css', 'utf8').replace(/\/\*.*?\*\//gs, '');
    const found: [string, object][] = [];
    let small = 0;
    let depth = 0;
    for (const [, opening, block, closing] of css.matchAll(
      /(@[^{;]+)\{|([^{}]+\{[^{}]*\})|(\})/g,
    )) {
      if (opening) {
        depth += 1;
        if (opening.includes('max-width')) small = depth;
      } else if (closing) {
        if (small === depth) small = 0;
        depth -= 1;
      } else {
        const [selectors, body] = block!.split('{') as [string, string];
        const [, font] = /(?:^|;)\s*font-family:\s*var\(--site-(\w+)-font/.exec(body) ?? [];
        const [, weight] = /(?:^|;)\s*font-weight:\s*([^;}]+)/.exec(body) ?? [];
        if (!font && !weight) continue;
        const heavy = weight?.startsWith('var(') ? 'theme' : Number(weight);
        for (const selector of selectors.split(','))
          found.push([
            selector.trim().replace(/\s+/g, ' '),
            {
              ...(font ? { font: font === 'field' ? 'device' : font } : {}),
              ...(weight ? { [small ? 'phone' : 'weight']: heavy } : {}),
            },
          ]);
      }
    }
    expect(TYPE_RULES).toEqual(found);
    // No letters come from the styles, and none change their shape
    expect(css).not.toMatch(/text-transform|font-variant|text-overflow|hyphens/);
    expect(css.match(/(?<!-)content:[^;]*/g)!.every((c) => c === "content: ''")).toBe(true);
    expect(readFileSync('src/site-renderer/published.css', 'utf8')).not.toMatch(/font-|content/);
  });
});

describe('texts of a page', () => {
  it('come with their typeface and weight, and those that nobody sees are left out', () => {
    const doc = buildTemplate('launch', { name: 'A & <B>', lang: 'ja' });
    const page = doc.pages[0]!;
    page.sections = [
      { id: 'a', type: 'hero', props: { heading: '題', primaryCta: button('押す') } },
      { id: 'b', type: 'specs', props: { heading: '仕様', rows: [row('項目', '値')] } },
      { id: 'c', type: 'faq', props: { items: [{ id: 'i', question: '問', answer: '答' }] } },
      { id: 'd', type: 'contact_form', props: form() },
    ] as typeof page.sections;
    const [{ body }] = bodies(doc) as [PublishedBody];
    const runs = [...runsOf(body)];
    const look = (text: string) => {
      const { font, weight, phone, first } = runs.find((r) => r.text === text)!;
      return [font, weight, ...(phone ? [phone] : []), ...(first ? ['first'] : [])];
    };
    expect(look('A & <B>')).toEqual(['heading', 700, 'first']);
    expect(look('題')).toEqual(['heading', 'theme', 'first']);
    expect(look('押す')).toEqual(['body', 600, 'first']);
    expect(look(doc.navigation.items[0]!.label)).toEqual(['body', 400, 600, 'first']);
    expect(look('仕様')).toEqual(['heading', 'theme']);
    expect(look('項目')).toEqual(['body', 400]);
    expect(look('問')).toEqual(['body', 600]);
    expect(look('答')).toEqual(['body', 400]);
    expect(look('お名前')).toEqual(['body', 600]);
    expect(look('同意する')).toEqual(['body', 400]);
    expect(look('選択肢')).toEqual(['device', 400]);
    // The trap for robots, and names for screen readers
    const seen = runs.map((r) => r.text).join('|');
    expect(seen).not.toMatch(/左右の矢印キー|この欄/);
    // What the 3D scene writes once it runs
    expect(seen).toContain('動きを止める');
  });

  const button = (label: string) => ({
    label,
    action: { type: 'url', url: 'https://example.com' },
  });
  const row = (label: string, value: string) => ({ id: 'r', label, value });
  const form = () => ({
    submitLabel: '送る',
    fields: [
      { id: 'n', name: 'name', label: 'お名前', type: 'text', required: true },
      { id: 'k', name: 'agree', label: '同意する', type: 'checkbox', required: false },
      { id: 's', name: 's', label: '種類', type: 'select', required: false, options: ['選択肢'] },
    ],
  });
});

describe('typefaces of a published site', () => {
  /** Reads every text of the pages like a browser. */
  async function check(pages: PublishedBody[]) {
    const { files, save, letters } = shelf();
    const fonts = await publishFonts(pages, library, save);
    const all = await letters();
    const lost = new Set<string>();
    let found = 0;
    for (const [i, page] of pages.entries()) {
      const used = new Set<string>();
      for (const { letter, file, first } of lettersOf(page, fonts[i]!.css, all)) {
        if (!file) {
          lost.add(letter);
          continue;
        }
        found += 1;
        used.add(file);
        if (first) expect(fonts[i]!.first).toContain(file);
      }
      // No page loads a file for nothing
      const named = fontRules(fonts[i]!.css).map((r) => r.file);
      expect(new Set(named)).toEqual(used);
    }
    return { files, fonts, lost: [...lost].sort().join(''), found };
  }

  it('have every letter that a page shows, in all languages', async () => {
    const sets = [
      { headingFont: 'zen-kaku', bodyFont: 'zen-kaku', headingWeight: 500 },
      { headingFont: 'dela', bodyFont: 'noto' },
      { headingFont: 'shippori', bodyFont: 'biz', headingWeight: 600 },
      { headingFont: 'wide', bodyFont: 'seed', headingWeight: 800 },
      { headingFont: 'gothic', bodyFont: 'maru' },
    ] as const;
    let i = 0;
    for (const key of TEMPLATE_KEYS) {
      const lang = LANGS[i % 3]!;
      const doc = set(buildTemplate(key, { name: NAMES[lang], lang }), sets[i++ % sets.length]!);
      const { lost, found } = await check(bodies(doc));
      expect(lost, `${key} ${lang}`).toMatch(FROM_THE_DEVICE[lang]);
      expect(found).toBeGreaterThan(300);
    }
  }, 60_000);

  it('have the letters of a site in several languages', async () => {
    const [ja, ...others] = LANGS.map((lang) =>
      buildTemplate('corporate', { name: '灯台デザイン', lang }),
    ) as [SiteDocument, SiteDocument, SiteDocument];
    ja.meta.languages = [
      { lang: 'en', publish: true },
      { lang: 'ko', publish: true },
    ];
    const doc = others.reduce(
      (site, other, i) => {
        const texts = translatableFields(other);
        const entries = translatableFields(ja).map(({ key, value }, n) => [
          key,
          { v: texts[n]!.value, s: 'approved' as const, h: sourceHash(value) },
        ]);
        const lang = (['en', 'ko'] as const)[i]!;
        return applyOps(site, [
          { op: 'set_translations', lang, entries: Object.fromEntries(entries) },
        ]).document;
      },
      set(ja, { headingFont: 'zen-kaku', bodyFont: 'zen-kaku' }),
    );
    const pages = bodies(doc);
    expect(new Set(pages.map((p) => p.lang))).toEqual(new Set(LANGS));
    const { lost, fonts } = await check(pages);
    // The names of the other languages in the menu
    expect(lost).toMatch(/^[한국어日本語]*$/);
    // Every page asks for its own language only, and for the name of the company
    for (const [i, { lang }] of pages.entries()) {
      const families = new Set(fontRules(fonts[i]!.css).map((r) => r.family));
      const names = {
        ja: ['ja-1', 'ja-2'],
        en: ['en-ja-1', 'en-ja-2'],
        ko: ['ko-ja-1', 'ko-ja-2', 'ko-ja-3'],
      };
      expect([...families].sort()).toEqual(names[lang].map((n) => `vx-calm-${n}`));
    }
  });

  it('put every text on the same line, also one without a space or a Latin letter', async () => {
    const texts = { ja: '月', en: 'Moon', ko: '달' };
    for (const font of WEB_FONTS)
      for (const lang of LANGS) {
        const doc = set(createStarterDocument({ name: texts[lang], lang }), { headingFont: font });
        const [fonts] = await publishFonts(
          [{ doc, lang, body: `<div class="site-root"><h1>${texts[lang]}</h1></div>` }],
          library,
          shelf().save,
        );
        // A browser takes the line from the first typeface with a space
        const rules = [...fonts!.css.matchAll(/@font-face\{(.*?)\}/g)].map(([, rule]) => rule!);
        const withSpace = rules.filter((rule) => /unicode-range:(.*,)?U\+20\b/.test(rule));
        expect(withSpace.join(), `${font} ${lang}`).toContain('local(');
        for (const rule of rules) {
          const measure = (name: string) =>
            Number(new RegExp(`${name}:([\\d.]+)%`).exec(rule)?.[1] ?? 100) / 100;
          const size = measure('size-adjust');
          expect(measure('ascent-override') * size).toBeCloseTo(0.88, 3);
          expect(measure('descent-override') * size).toBeCloseTo(0.12, 3);
        }
      }
  });

  it('are one stylesheet for the first screens of all templates, and one for each', async () => {
    for (const lang of LANGS) {
      const { all, shop } = templateTexts(lang);
      expect(all).toHaveLength(TEMPLATE_KEYS.length);
      for (const texts of [all, shop]) {
        const { files, save, letters } = shelf();
        const css = await fontsForAll(texts, library, save);
        const known = await letters();
        const lost = new Set<string>();
        for (const text of texts)
          for (const { letter, file } of lettersOf(text, css, known)) if (!file) lost.add(letter);
        expect([...lost].join(''), lang).toMatch(FROM_THE_DEVICE[lang]);
        const kb = [...files.values()].reduce((sum, file) => sum + file.length, 0) / 1024;
        expect(files.size).toBeLessThan(25);
        expect(kb).toBeLessThan(180);
      }
    }
  }, 60_000);

  it('are nothing for a site with the typefaces of the device', async () => {
    const pages = bodies(createStarterDocument({ name: 'x' }));
    const { save, files } = shelf();
    const [fonts] = await publishFonts(pages, library, save);
    expect(fonts).toEqual({ css: '', first: [] });
    expect(files.size).toBe(0);
    const doc = createStarterDocument({ name: 'x' });
    const input = { doc, page: doc.pages[0]!, assets, runtime };
    expect(pageHtml(input, renderPageBody(input), fonts)).toBe(renderPublishedPage(input));
    expect(renderPublishedPage(input)).not.toMatch(/font-face|preload|woff2|vx-|kana|field-font/);
  });

  it('are named in the head of the page, with those who made them', async () => {
    const doc = set(createStarterDocument({ name: '灯台' }), {
      headingFont: 'plex',
      bodyFont: 'plex',
    });
    const { save, files } = shelf();
    const input = { doc, page: doc.pages[0]!, assets, runtime };
    const body = renderPageBody(input);
    const [fonts] = await publishFonts([{ doc, lang: 'ja', body }], library, save);
    const html = pageHtml(input, body, fonts);
    const [head] = html.split('</head>') as [string];
    const style = /<style>(.*?)<\/style>/s.exec(head)![1]!;
    expect(style).toMatch(/^\/\*! [^*]*IBM Corp[^*]*https:\/\/openfontlicense\.org \*\/@font-face/);
    // The copyright line is the only place for a name its authors have reserved
    expect(style.replace(/^\/\*.*?\*\//s, '')).not.toMatch(/plex|ibm/i);
    for (const name of fonts!.first)
      expect(head).toContain(
        `<link rel="preload" href="${name}" as="font" type="font/woff2" crossorigin>`,
      );
    for (const file of files.values()) {
      const names = fontNames(Buffer.from(await decompress(file)));
      expect(names.get(0)).toMatch(/IBM Corp/);
      expect(names.get(13)).toMatch(/Open Font License/);
      expect(names.get(6)).toMatch(/^vxtech-/);
    }
  });

  it('close up headings where the typeface can do it, and never exchange a letter for that', async () => {
    const closeUp = { noto: true, plex: true, shippori: true, seed: false } as const;
    for (const [headingFont, tight] of Object.entries(closeUp) as [WebFont, boolean][]) {
      const { files, save } = shelf();
      const doc = buildTemplate('corporate', { name: NAMES.ja, lang: 'ja' });
      await publishFonts(bodies(set(doc, { headingFont, bodyFont: 'zen-kaku' })), library, save);
      const moves = new Set<string>();
      for (const file of files.values()) {
        const font = Buffer.from(await decompress(file));
        for (const feature of featuresOf(font, 'GPOS')) moves.add(feature);
        const exchanges = featuresOf(font, 'GSUB');
        for (const feature of ['palt', 'halt', 'chws'])
          expect(exchanges, headingFont).not.toContain(feature);
      }
      expect(moves.has('palt'), headingFont).toBe(tight);
    }
  });

  it('stay small', async () => {
    const doc = set(createStarterDocument({ name: '灯台デザイン' }), {
      headingFont: 'zen-kaku',
      bodyFont: 'zen-kaku',
    });
    const known = [...(await library.letters('calm-ja-400'))].filter(
      (c) => c >= 0x4e00 && c < 0x9fff,
    );
    const kanji = known.filter((_, i) => i % Math.floor(known.length / 600) === 0).slice(0, 600);
    doc.pages[0]!.sections = [
      {
        id: 'long',
        type: 'text',
        props: { heading: 'はじめに', body: String.fromCodePoint(...kanji) },
      },
    ] as SiteDocument['pages'][number]['sections'];
    const { save, files } = shelf();
    await publishFonts(bodies(doc), library, save);
    const sizes = [...files.values()].map((f) => f.length / 1024).sort((a, b) => b - a);
    // The task: about 150 KB for a weight with 600 characters
    expect(sizes[0]).toBeGreaterThan(50);
    expect(sizes[0]).toBeLessThan(120);
    expect(sizes.slice(1).every((kb) => kb < 12)).toBe(true);
  });
});

describe('files of many pages', () => {
  const letters = (...ranges: [from: number, to: number][]) =>
    new Set(ranges.flatMap(([from, to]) => Array.from({ length: to - from }, (_, i) => from + i)));

  it('are one file while the pages have most letters in common', () => {
    const { shared, own } = split([letters([0, 400]), letters([0, 420]), letters([50, 380])]);
    expect(shared).toEqual(letters([0, 420]));
    expect(own.every((o) => o.size === 0)).toBe(true);
    expect(split([letters([0, 900])]).shared).toEqual(letters([0, 900]));
  });

  it('are one for all pages and one for each when that saves something', () => {
    const of = (i: number): [number, number] => [1000 + i * 200, 1200 + i * 200];
    const { shared, own } = split(Array.from({ length: 10 }, (_, i) => letters([0, 300], of(i))));
    expect(shared).toEqual(letters([0, 300]));
    expect(own).toEqual(Array.from({ length: 10 }, (_, i) => letters(of(i))));
  });

  it('are told apart by short ranges', () => {
    expect(rangesAround([1, 2, 5, 9, 20], [3, 12])).toEqual([
      [1, 2],
      [5, 9],
      [20, 20],
    ]);
    expect(rangesAround([4, 90], [])).toEqual([[4, 90]]);
  });
});
