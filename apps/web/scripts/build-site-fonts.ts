/**
 * Packs the typefaces of the sites for production (part of `pnpm build`, and not checked in):
 *
 *   pnpm site-fonts:build
 *
 * Reads the npm packages, removes what the renderer does not use, gives the files names of our own
 * (server/fonts/rename.ts) and compresses them. The server cuts its slices and subsets from these files
 * (server/fonts/library.ts). What shows many typefaces with few letters each is cut here: the samples in
 * the list of typefaces, and the templates.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import type { SiteLang } from '@mirai/site-schema';
import { sampleFaces } from '../src/server/fonts/css';
import { FACE_IDS, familyOf } from '../src/server/fonts/families';
import { loadHarfbuzz } from '../src/server/fonts/harfbuzz';
import {
  fileName,
  fontLibrary,
  packedFonts,
  packedName,
  type FontManifest,
  type TemplateSheets,
} from '../src/server/fonts/library';
import { factsOf, licences, originalFace, wasmFile } from '../src/server/fonts/packages';
import { woffOf } from '../src/server/fonts/sfnt';
import { charactersOf } from '../src/server/fonts/slices';
import { fontsForAll, type SaveFont } from '../src/server/publish/fonts';
import { templateTexts } from '../src/server/publish/template-fonts';
import { FONTS_VERSION } from '../src/site-renderer/fonts';

const out = process.argv[2] ?? 'dist/fonts';
const LANGS = ['ja', 'en', 'ko'] as const;
/** 9 takes four times as long for 5 % less. */
const QUALITY = 5;
const compress = promisify(brotliCompress);

async function main() {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const manifest: FontManifest = { version: FONTS_VERSION, faces: {} };
  const harfbuzz = await readFile(wasmFile());
  const cut = await loadHarfbuzz(harfbuzz);
  const waiting = [...FACE_IDS];
  let [before, after] = [0, 0];
  const packNext = async () => {
    for (let face = waiting.shift(); face; face = waiting.shift()) {
      const font = await originalFace(face);
      manifest.faces[face] = factsOf(face, font);
      const file = await compress(font, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: QUALITY,
          [constants.BROTLI_PARAM_SIZE_HINT]: font.length,
        },
      });
      await writeFile(path.join(out, packedName(face)), file);
      for (const lang of LANGS)
        if (sampleFaces(lang).includes(face)) {
          const sample = await woffOf(cut(font, charactersOf(familyOf(face), lang)));
          await writeFile(path.join(out, fileName(face, lang)), sample);
        }
      before += font.length;
      after += file.length;
    }
  };
  // As many as Node has threads for zlib
  await Promise.all([packNext(), packNext(), packNext(), packNext()]);
  await writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(path.join(out, 'harfbuzz.wasm'), harfbuzz);
  await writeFile(path.join(out, 'licences.txt'), await licences());
  manifest.templates = await cutTemplates();
  await writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest));
  const mb = (n: number) => (n / 1e6).toFixed(0);
  console.log(
    `site fonts: ${FACE_IDS.length} files, ${mb(before)} MB -> ${mb(after)} MB in ${out}`,
  );
}

/** Makes the stylesheets for the built-in templates, and says what they are called. */
async function cutTemplates(): Promise<NonNullable<FontManifest['templates']>> {
  const library = fontLibrary(await packedFonts(out));
  const made = new Set<string>();
  const save: SaveFont = async (name, make) => {
    if (!made.has(name)) await writeFile(path.join(out, name), await make());
    made.add(name);
    return name;
  };
  const sheetsOf = async (lang: SiteLang) => {
    const names: [string, string][] = [];
    for (const [key, texts] of Object.entries(templateTexts(lang))) {
      const css = await fontsForAll(texts, library, save);
      const name = `templates-${createHash('sha256').update(css).digest('hex').slice(0, 16)}.css`;
      await writeFile(path.join(out, name), css);
      names.push([key, name]);
    }
    return Object.fromEntries(names) as TemplateSheets;
  };
  return { ja: await sheetsOf('ja'), en: await sheetsOf('en'), ko: await sheetsOf('ko') };
}

void main();
