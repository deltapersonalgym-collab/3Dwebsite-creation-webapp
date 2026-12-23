import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliDecompress } from 'node:zlib';
import type { SiteLang } from '@mirai/site-schema';
import { fontByCode, FONTS_VERSION, PAGE_LANGS, pageLangCode } from '@/site-renderer/fonts';
import type { TemplateKey } from '@/templates';
import { facesOf, fontSheetText, sampleFaces, sampleSheetText, type FaceFacts } from './css';
import { familyOf, isFace, type FaceId } from './families';
import { loadHarfbuzz } from './harfbuzz';
import { glyphsOf, woffOf } from './sfnt';
import { charactersOf, LATIN_SLICES, type SliceId } from './slices';

/**
 * The typefaces of the sites as this server gives them out.
 *
 * The complete files stay here (118 MB for all of them, compressed). While somebody works on a site, the
 * app sends pieces of them, cut when a browser asks for one: opening a file takes 10 to 50 ms, a cut
 * about one. A published site gets files with exactly the letters it uses (publish/fonts.ts).
 */

/** Where the complete files come from: the packed directory, or the npm packages in development. */
export interface FontSource {
  harfbuzz(): Promise<Buffer>;
  facts(face: FaceId): Promise<FaceFacts>;
  font(face: FaceId): Promise<Buffer>;
  /**
   * A file that the build has made, because everybody sees the same few letters of it: the samples of the
   * list, and the templates.
   */
  ready?(name: string): Promise<Buffer>;
  /** Names of the stylesheets among them. */
  templates?: FontManifest['templates'];
  licences(): Promise<string>;
}

/** Stylesheets for the first screens of all templates, and for each template as a whole. */
export type TemplateSheets = Record<'all' | TemplateKey, string>;

export interface FontManifest {
  version: string;
  faces: Record<string, FaceFacts>;
  templates?: Record<SiteLang, TemplateSheets>;
}

const unpack = promisify(brotliDecompress);

/** Does something once. After a failure the next one tries again. */
export function once<T>(work: () => Promise<T>): () => Promise<T> {
  let result: Promise<T> | undefined;
  return () =>
    (result ??= work().catch((err: unknown) => {
      result = undefined;
      throw err;
    }));
}

/** Name of a complete typeface in the packed directory. */
export const packedName = (face: FaceId): string => `${face}.ttf.br`;

/** What scripts/build-site-fonts.ts has written. */
export async function packedFonts(directory: string): Promise<FontSource> {
  const read = (name: string) =>
    readFile(path.resolve(/*turbopackIgnore: true*/ process.cwd(), directory, name));
  const manifest = JSON.parse((await read('manifest.json')).toString()) as FontManifest;
  const { version, faces, templates } = manifest;
  if (version !== FONTS_VERSION) throw new Error(`${directory} is from another version`);
  return {
    harfbuzz: () => read('harfbuzz.wasm'),
    async facts(face) {
      const facts = faces[face];
      if (!facts) throw new Error(`${directory} has no ${face}`);
      return facts;
    },
    font: async (face) => unpack(await read(packedName(face))),
    ready: read,
    templates,
    licences: async () => (await read('licences.txt')).toString(),
  };
}

/** Keeps what was used last, up to a number of bytes. */
class Recent<V> {
  private readonly items = new Map<string, { value: V; size: number }>();
  private size = 0;
  constructor(private readonly limit: number) {}

  get(key: string): V | undefined {
    const item = this.items.get(key);
    if (!item) return undefined;
    this.items.delete(key);
    this.items.set(key, item);
    return item.value;
  }

  add(key: string, value: V, size: number) {
    this.items.set(key, { value, size });
    this.size += size;
    for (const [oldest, item] of this.items) {
      if (this.size <= this.limit || oldest === key) break;
      this.items.delete(oldest);
      this.size -= item.size;
    }
  }
}

/** Runs a few at a time, the others wait. */
function queue(places: number) {
  const waiting: (() => void)[] = [];
  let free = places;
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (free === 0) await new Promise<void>((next) => waiting.push(next));
    else free -= 1;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}

interface Face {
  font: Buffer;
  letters: ReadonlySet<number>;
}

/** A file for the browser. */
export interface FontFile {
  type: 'text/css; charset=utf-8' | 'text/plain; charset=utf-8' | 'font/woff' | 'font/woff2';
  body: Buffer;
}

export interface FontLibrary {
  /** A file below /fonts/<version>/. Nothing if there is no such file; the list of them is finite. */
  file(name: string): Promise<FontFile | undefined>;
  /** The one for the templates in a language, if the build has made it. */
  templateSheet(lang: SiteLang, key: keyof TemplateSheets): string | undefined;
  /** The characters a cut has. */
  letters(face: FaceId): Promise<ReadonlySet<number>>;
  facts(face: FaceId): Promise<FaceFacts>;
  /** A TrueType file with some characters of a cut. */
  cut(face: FaceId, letters: Iterable<number>): Promise<Buffer>;
}

const MB = 2 ** 20;

export function fontLibrary(source: FontSource): FontLibrary {
  const harfbuzz = once(async () => loadHarfbuzz(await source.harfbuzz()));
  const faces = new Recent<Face>(64 * MB);
  const opening = new Map<FaceId, Promise<Face>>();
  const twoAtATime = queue(2);

  /** Several slices of one typeface are asked for at once: they share the file. */
  function open(id: FaceId): Promise<Face> {
    const known = faces.get(id);
    if (known) return Promise.resolve(known);
    let job = opening.get(id);
    if (!job) {
      job = twoAtATime(async () => {
        const font = await source.font(id);
        const face = { font, letters: new Set(glyphsOf(font).keys()) };
        faces.add(id, face, font.length);
        return face;
      }).finally(() => opening.delete(id));
      opening.set(id, job);
    }
    return job;
  }

  async function cut(id: FaceId, letters: Iterable<number>): Promise<Buffer> {
    const [{ font }, cutFont] = await Promise.all([open(id), harfbuzz()]);
    return cutFont(font, letters);
  }

  const factsFor = async (ids: FaceId[]) => {
    const all = await Promise.all(ids.map(async (id) => [id, await source.facts(id)] as const));
    const known = new Map(all);
    return (id: FaceId) => known.get(id)!;
  };

  async function make(name: string): Promise<FontFile | undefined> {
    const text = (type: FontFile['type'], body: string) => ({ type, body: Buffer.from(body) });
    if (name === 'licences.txt') return text('text/plain; charset=utf-8', await source.licences());
    if (OF_TEMPLATES.test(name)) {
      const body = await source.ready?.(name).catch(ifMissing);
      const type = name.endsWith('.css') ? 'text/css; charset=utf-8' : 'font/woff2';
      return body && { type, body };
    }

    const [, sheet, page] = /^([a-z]+)\.([a-z]{2}(?:-[a-z]{2})?)\.css$/.exec(name) ?? [];
    if (sheet && page) {
      const lang = PAGE_LANGS.find((p) => pageLangCode(p) === page);
      const font = fontByCode(sheet);
      if (!lang || (!font && (sheet !== 'samples' || lang.lang !== page))) return undefined;
      const facts = await factsFor(font ? facesOf(font, lang) : sampleFaces(lang.lang));
      return text(
        'text/css; charset=utf-8',
        font
          ? fontSheetText(font, lang, facts, fileName)
          : sampleSheetText(lang.lang, facts, fileName),
      );
    }

    const [, face, slice] = /^([a-z]+-[a-z]{2}-\d{3})-([a-z0-9]+)\.woff$/.exec(name) ?? [];
    if (!face || !slice || !isFace(face)) return undefined;
    const { slices } = await source.facts(face);
    const sample = isSample(slice) && sampleFaces(slice).includes(face);
    if (!sample && !slices.includes(slice) && !LATIN_SLICES.includes(slice)) return undefined;
    if (sample && source.ready) return { type: 'font/woff', body: await source.ready(name) };
    const letters = charactersOf(familyOf(face), slice);
    if (!letters.length) return undefined;
    return { type: 'font/woff', body: await woffOf(await cut(face, letters)) };
  }

  const files = new Recent<FontFile>(16 * MB);
  const making = new Map<string, Promise<FontFile | undefined>>();
  return {
    file(name) {
      const known = files.get(name);
      if (known) return Promise.resolve(known);
      let job = making.get(name);
      if (!job) {
        job = make(name)
          .then((file) => {
            if (file) files.add(name, file, file.body.length);
            return file;
          })
          .finally(() => making.delete(name));
        making.set(name, job);
      }
      return job;
    },
    templateSheet: (lang, key) => source.templates?.[lang][key],
    letters: async (face) => (await open(face)).letters,
    facts: source.facts,
    cut,
  };
}

/** Their names say what is in them. */
const OF_TEMPLATES = /^(?:templates-[0-9a-f]{16}\.css|[0-9a-f]{64}\.woff2)$/;
const ifMissing = (err: NodeJS.ErrnoException) => {
  if (err.code !== 'ENOENT') throw err;
  return undefined;
};

/** Next to the stylesheet, so that it needs no path. */
export const fileName = (face: FaceId, slice: SliceId) => `${face}-${slice}.woff`;
const isSample = (slice: SliceId): slice is SiteLang => ['ja', 'en', 'ko'].includes(slice);
