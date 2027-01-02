import { createHash } from 'node:crypto';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { SiteDocument, SiteLang } from '@mirai/site-schema';
import {
  FONTS_VERSION,
  isWebFont,
  nearestWeight,
  pageLang,
  pageLangCode,
  partName,
  partsOf,
  weightsOf,
  type PageLang,
  type WebFont,
} from '@/site-renderer/fonts';
import type { SceneBlockProps } from '@/site-renderer/scene/SceneBlock';
import { answersFor, cutFor, fontFace, standIns, weightSpans } from '../fonts/css';
import type { FaceId } from '../fonts/families';
import type { FontLibrary } from '../fonts/library';
import type { Ranges } from '../fonts/slices';
import { packWoff2 } from '../fonts/woff2';

/**
 * The typefaces of a published site, cut to the letters on its pages.
 *
 * The finished HTML says which letters stand where, so nothing has to know what a section or a language
 * is made of. Every page names its files in its own head. Letters of many pages are in one file that a
 * visitor loads once, the others in a file of the page (`split`).
 */

/** How a text is set. `phone` is a second weight that it has on small screens. */
interface Look {
  font: 'heading' | 'body' | 'device';
  weight: number | 'theme';
  phone?: number;
}

const HEADING = { font: 'heading', weight: 'theme' } as const;
const DEVICE = { font: 'device' } as const;
/** What site.css says about typefaces and weights, in its order (fonts.test.ts compares the two). */
export const TYPE_RULES: readonly (readonly [selector: string, look: Partial<Look>])[] = [
  ['.site-root', { font: 'body' }],
  ['.site-root h1', HEADING],
  ['.site-root h2', HEADING],
  ['.site-root h3', HEADING],
  ['.site-brand', { font: 'heading', weight: 700 }],
  ['.site-specs th', { weight: 400 }],
  ['.site-faq summary', { weight: 600 }],
  ['.site-btn', { weight: 600 }],
  ['.site-field label', { weight: 600 }],
  ['.site-field--check label', { weight: 400 }],
  ['.site-field input', DEVICE],
  ['.site-field textarea', DEVICE],
  ['.site-field select', DEVICE],
  ['.site-required', { weight: 400 }],
  ['.site-scene__hotspot', { weight: 600 }],
  ['.site-scene--scroll_explainer .site-scene__steps li', { weight: 600 }],
  ['.site-overlay', { weight: 600 }],
  ['.site-menu:popover-open .site-nav a', { phone: 600 }],
  ['.site-menu[data-open] .site-nav a', { phone: 600 }],
];
/** Texts for screen readers and traps for robots. */
const NEVER_SEEN = ['site-visually-hidden', 'site-hp'];

interface Tag {
  name: string;
  classes: string[];
}
const parseCompound = (selector: string): Tag => {
  const [, name = '', classes = ''] = /^([a-z\d]*)((?:\.[\w-]+)*)/.exec(selector) ?? [];
  return { name, classes: classes.split('.').slice(1) };
};
const RULES = TYPE_RULES.map(([selector, look]) => ({
  steps: selector.split(' ').map(parseCompound).reverse(),
  look,
}));
const fits = (tag: Tag, wanted: Tag) =>
  (!wanted.name || wanted.name === tag.name) &&
  wanted.classes.every((c) => tag.classes.includes(c));
/** Whether the last tag of a path is what a selector means. */
function selects([own, ...above]: Tag[], path: readonly Tag[]): boolean {
  if (!fits(path.at(-1)!, own!)) return false;
  let at = path.length - 2;
  for (const wanted of above) {
    while (at >= 0 && !fits(path[at]!, wanted)) at -= 1;
    if (at < 0) return false;
    at -= 1;
  }
  return true;
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
};
/** React writes `<` in no other place than before a tag, and closes every element. */
const MARKUP = /<!--.*?-->|<(\/?)([a-z][a-z\d]*)((?:"[^"]*"|[^">])*)>|([^<]+)/gs;

export interface Run extends Look {
  text: string;
  /** In the header or the first section: on the first screen. */
  first: boolean;
}

/** The texts a visitor of a page can see, and how they are set. */
export function* runsOf(html: string): Generator<Run> {
  const path: (Tag & { look: Look; seen: boolean })[] = [];
  let first = true;
  for (const [, closes, name, attributes = '', text] of html.matchAll(MARKUP)) {
    const inside = path.at(-1);
    if (text !== undefined) {
      if (inside?.name === 'script') yield* laterTexts(text, inside.look, first);
      else if (inside?.seen)
        yield {
          ...inside.look,
          text: text.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]!),
          first,
        };
    } else if (closes) {
      path.pop();
      if (name === 'section') first = false;
    } else if (name && !attributes.endsWith('/')) {
      const tag = {
        name,
        classes: (/ class="([^"]*)"/.exec(attributes)?.[1] ?? '').split(' '),
        look: inside?.look ?? { font: 'device' as const, weight: 400 },
        seen: inside?.seen ?? true,
      };
      path.push(tag);
      for (const { steps, look } of RULES)
        if (selects(steps, path)) tag.look = { ...tag.look, ...look };
      if (NEVER_SEEN.some((c) => tag.classes.includes(c))) tag.seen = false;
    }
  }
}

/** Names for screen readers, and messages of the preview. */
const UNSEEN: readonly string[] = [
  'hotspots',
  'loading',
  'failed',
  'shown',
  'hintSteps',
  'hintRotate',
  'modelErrorPoster',
  'modelErrorShape',
] satisfies (keyof NonNullable<SceneBlockProps['strings']>)[];
/** What a 3D scene writes once it runs: the names of its buttons, and one caption after the other. */
function* laterTexts(json: string, look: Look, first: boolean): Generator<Run> {
  const { scene, strings = {} } = JSON.parse(json) as SceneBlockProps;
  const names = Object.entries(strings).flatMap(([key, text]) =>
    UNSEEN.includes(key) ? [] : text,
  );
  const captions = (scene.steps ?? []).map((step) => step.caption);
  yield { ...look, text: [...names, ...captions, '0123456789 /：'].join(''), first };
}

const SOFT_HYPHEN = 0xad;
/** The characters a browser looks for in a typeface. */
function charactersIn(text: string): Set<number> {
  // It puts a letter and its accent together if they come apart
  const codes = new Set([...text, ...text.normalize('NFC')].map((c) => c.codePointAt(0)!));
  if (codes.has(SOFT_HYPHEN)) codes.add(0x2010).add(0x2d);
  for (const c of codes) if (c < 0x20) codes.delete(c);
  return codes;
}

export interface PublishedBody {
  /** As the page shows it, in its language. */
  doc: SiteDocument;
  lang: SiteLang;
  body: string;
}

/** The letters that a page takes from one family of a set. */
interface Need {
  part: number;
  face: FaceId;
  letters: Set<number>;
  /** Some of them are on the first screen. */
  first: Set<number>;
}
interface Use {
  font: WebFont;
  weight: number;
  needs: Need[];
}

async function usesOf(
  bodies: readonly PublishedBody[],
  page: PageLang,
  library: FontLibrary,
): Promise<Use[]> {
  const texts = new Map<string, { font: WebFont; weight: number; all: string; first: string }>();
  for (const { doc, body } of bodies) {
    const { headingFont, bodyFont, headingWeight = 700 } = doc.theme.typography;
    const fonts = { heading: headingFont, body: bodyFont };
    for (const run of runsOf(body)) {
      const font = run.font !== 'device' && fonts[run.font];
      if (!font || !isWebFont(font)) continue;
      const add = (asked: number, first: boolean) => {
        const weight = nearestWeight(weightsOf(font, page.lang), asked);
        const key = `${font} ${weight}`;
        const known = texts.get(key) ?? { font, weight, all: '', first: '' };
        known.all += run.text;
        if (first) known.first += run.text;
        texts.set(key, known);
      };
      add(run.weight === 'theme' ? headingWeight : run.weight, run.first);
      if (run.phone) add(run.phone, false);
    }
  }

  const uses: Use[] = [];
  for (const { font, weight, all, first } of texts.values()) {
    const parts = await Promise.all(
      partsOf(font, page).map(async (part) => {
        const face = cutFor(part.family, weight);
        return { part, face, known: await library.letters(face) };
      }),
    );
    const [letters, early] = [charactersIn(all), charactersIn(first)];
    // The families are asked one after the other
    const needs = parts.map(({ part, face, known }, i): Need => {
      const mine = [...letters].filter((c) => answersFor(part, page, c) && known.has(c));
      for (const c of mine) letters.delete(c);
      return {
        part: i,
        face,
        letters: new Set(mine),
        first: new Set(mine.filter((c) => early.has(c))),
      };
    });
    uses.push({ font, weight, needs: needs.filter((need) => need.letters.size) });
  }
  return uses;
}

/** A visitor reads two or three pages. A letter that is on so many of them is cheaper in a shared file. */
const COMMON = 0.4;
/** Another file has to save a page at least this many letters on average: about 15 KB. */
const WORTH_A_FILE = 120;

/** Which letters of some pages go into a file for all of them, and which into one for each page. */
export function split(pages: readonly ReadonlySet<number>[]): {
  shared: Set<number>;
  own: Set<number>[];
} {
  const count = new Map<number, number>();
  for (const letters of pages) for (const c of letters) count.set(c, (count.get(c) ?? 0) + 1);
  const common = Math.max(2, pages.length * COMMON);
  const shared = new Set([...count].filter(([, n]) => n >= common).map(([c]) => c));
  const own = pages.map((letters) => new Set([...letters].filter((c) => !shared.has(c))));
  const loaded = own.reduce((sum, letters) => sum + shared.size + letters.size, 0) / pages.length;
  return count.size - loaded >= WORTH_A_FILE
    ? { shared, own }
    : { shared: new Set(count.keys()), own: pages.map(() => new Set()) };
}

/**
 * Ranges with all of the letters and none of the others. What lies between two letters and is on no text of
 * the page may be in a range: it keeps them short.
 */
export function rangesAround(letters: readonly number[], others: readonly number[]): Ranges {
  const wanted = new Set(letters);
  const ranges: [number, number][] = [];
  let open = false;
  for (const c of [...new Set([...letters, ...others])].sort((a, b) => a - b)) {
    const mine = wanted.has(c);
    if (mine && open) ranges.at(-1)![1] = c;
    else if (mine) ranges.push([c, c]);
    open = mine;
  }
  return ranges;
}

export interface PageFonts {
  /** The rules for `<style>`. */
  css: string;
  /** The files of the first screen. */
  first: string[];
}

interface FontFile {
  address: string;
  letters: ReadonlySet<number>;
}
/** Puts a file next to the other files of the site and says where. It is made only if it is not there yet. */
export type SaveFont = (name: string, make: () => Promise<Buffer>) => Promise<string>;

/** What the pages of a site need of the typefaces, in the order of the pages. */
export const publishFonts = (
  pages: readonly PublishedBody[],
  library: FontLibrary,
  save: SaveFont,
): Promise<PageFonts[]> =>
  fontsOf(
    pages.map((page) => [page]),
    library,
    save,
  );

/** The rules for one page that shows several sites in one language, like the templates to choose from. */
export const fontsForAll = async (
  sites: readonly PublishedBody[],
  library: FontLibrary,
  save: SaveFont,
): Promise<string> => (await fontsOf([sites], library, save))[0]!.css;

async function fontsOf(
  shown: readonly (readonly PublishedBody[])[],
  library: FontLibrary,
  save: SaveFont,
): Promise<PageFonts[]> {
  const pages = shown.map(([body]) => pageLang(body!.doc, body!.lang));
  const uses: Use[][] = [];
  for (const [i, bodies] of shown.entries()) uses.push(await usesOf(bodies, pages[i]!, library));

  const code = (page: number) => pageLangCode(pages[page]!);
  /** Pages of another language have hardly any letters in common, so they share no file. */
  const groups = new Map<string, { face: FaceId; pages: Map<number, Set<number>> }>();
  const groupOf = (page: number, face: FaceId) => `${code(page)} ${face}`;
  for (const [page, list] of uses.entries())
    for (const { face, letters } of list.flatMap((use) => use.needs)) {
      const group = groups.get(groupOf(page, face)) ?? { face, pages: new Map() };
      groups.set(groupOf(page, face), group);
      const known = group.pages.get(page) ?? new Set();
      for (const c of letters) known.add(c);
      group.pages.set(page, known);
    }

  const files = new Map<string, FontFile[]>();
  for (const [key, group] of groups) {
    const { shared, own } = split([...group.pages.values()]);
    const common = shared.size ? [await write(library, save, group.face, shared)] : [];
    for (const [i, page] of [...group.pages.keys()].entries()) {
      const rest = own[i]!.size ? [await write(library, save, group.face, own[i]!)] : [];
      files.set(`${page} ${key}`, [...common, ...rest]);
    }
  }

  const result: PageFonts[] = [];
  for (const [i, page] of pages.entries()) {
    const rules: string[] = [];
    const first = new Set<string>();
    const authors = new Set<string>();
    for (const { font, weight, needs } of uses[i]!) {
      const { span } = weightSpans(font, page.lang).find((s) => s.weight === weight)!;
      const pieces = needs.flatMap((need) =>
        files.get(`${i} ${groupOf(i, need.face)}`)!.flatMap((file) => {
          const letters = [...need.letters].filter((c) => file.letters.has(c));
          return letters.length ? [{ ...need, file, letters }] : [];
        }),
      );
      for (const [n, piece] of pieces.entries()) {
        const { size } = partsOf(font, page)[piece.part]!;
        // A browser asks the first family of a text first, and in a family the last rule
        const others = pieces.filter(
          (p, m) => p.part > piece.part || (p.part === piece.part && m < n),
        );
        rules.push(
          fontFace({
            family: partName(font, page, piece.part),
            src: `url(${piece.file.address})format("woff2")`,
            weights: span,
            size,
            range: rangesAround(
              piece.letters,
              others.flatMap((p) => p.letters),
            ),
          }),
        );
        if (piece.letters.some((c) => piece.first.has(c))) first.add(piece.file.address);
      }
      for (const { face } of needs) authors.add((await library.facts(face)).copyright);
      const facts = partsOf(font, page).map((part) => library.facts(cutFor(part.family, weight)));
      rules.push(...standIns(font, page, weight, span, await Promise.all(facts)));
    }
    if (authors.size) rules.unshift(licence(authors));
    result.push({ css: rules.join(''), first: [...first] });
  }
  return result;
}

/** The names of the typefaces are ours, so a page says who made them. */
const licence = (authors: Iterable<string>) =>
  `/*! Typefaces cut to the letters of this page. ${[...authors].join(' / ')} / ` +
  'SIL Open Font License 1.1, https://openfontlicense.org */';

async function write(
  library: FontLibrary,
  save: SaveFont,
  face: FaceId,
  letters: ReadonlySet<number>,
): Promise<FontFile> {
  const sorted = [...letters].sort((a, b) => a - b);
  // The same letters always make the same file, so its name is known before it is made
  const name = createHash('sha256')
    .update(`${FONTS_VERSION} ${face} ${sorted.join()}`)
    .digest('hex');
  const address = await save(`${name}.woff2`, async () => {
    // Packing keeps the process busy for some 100 ms. The worker has other jobs, too
    await nextTurn();
    return packWoff2(await library.cut(face, sorted));
  });
  return { address, letters };
}
