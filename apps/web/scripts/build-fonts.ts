/**
 * Cuts the open-licensed typefaces down to the characters voxigon uses.
 *
 *   pnpm fonts:build [cache directory]
 *
 * Writes the Latin typefaces of the app to src/fonts, and the headlines of the public pages, one file
 * per language, to public/fonts. The results are committed, so neither the build nor CI needs the
 * originals. Run it again after changing a headline in src/marketing/texts.ts.
 *
 * Sources, all under the SIL Open Font License 1.1 (licence texts next to the results):
 *   Mona Sans      @fontsource-variable/mona-sans
 *   LINE Seed JP   @expo-google-fonts/line-seed-jp
 *   Pretendard     pretendard
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import subsetFont from 'subset-font';
import { UI_LOCALES, type UiLocale } from '../src/i18n/locales';
import { headlineLetters } from '../src/marketing/texts';
import { ABOVE, BELOW, isLatinIn } from '../src/server/fonts/css';
import { renameFont } from '../src/server/fonts/rename';
import { withWidths } from '../src/server/fonts/sfnt';
import { rangesOf, unicodeRange } from '../src/server/fonts/slices';

const PACKAGES = {
  mona: '@fontsource-variable/mona-sans@5.3.1',
  seed: '@expo-google-fonts/line-seed-jp@0.4.3',
  pretendard: 'pretendard@1.3.9',
};

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const app = here('../src/fonts');
const site = here('../public/fonts');
const cache = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'voxigon-fonts-'));

/** Downloads a package once and returns its directory. */
function source(key: keyof typeof PACKAGES): string {
  const dir = join(cache, key);
  if (!existsSync(join(dir, 'package.json'))) {
    mkdirSync(dir, { recursive: true });
    const packed = execFileSync('npm', ['pack', PACKAGES[key], '--silent'], {
      cwd: cache,
      encoding: 'utf8',
    });
    const file = packed.trim().split('\n').at(-1)!;
    execFileSync('tar', ['xzf', file, '-C', dir, '--strip-components=1'], { cwd: cache });
  }
  return dir;
}

function range(from: number, to: number): string {
  return String.fromCodePoint(...Array.from({ length: to - from + 1 }, (_, i) => from + i));
}

type Axes = Record<string, number | { min: number; max: number }>;
/** The published types of the package are older than the package. */
type Options = NonNullable<Parameters<typeof subsetFont>[2]> & {
  noHinting?: boolean;
  keepAllGlyphs?: boolean;
};
async function cut(
  font: Buffer,
  text: string,
  name: string,
  variationAxes?: Axes,
  headline?: { widths?: Record<string, number> },
) {
  // At the size of a headline nothing is left for hints to improve
  const small: Options = { targetFormat: 'truetype', variationAxes, noHinting: !!headline };
  const packed: Options = { targetFormat: 'woff2', keepAllGlyphs: true };
  const letters = withWidths(await subsetFont(font, text, small), headline?.widths ?? {});
  return subsetFont(renameFont(letters, name), '', packed);
}
const report = (file: string, data: Buffer) =>
  console.log(`${file}  ${(data.length / 1024).toFixed(1)} KB`);

mkdirSync(app, { recursive: true });

// Latin: one file for text and controls, one for headlines (wide and semibold, like the wordmark)
const latin = range(0x20, 0x7e) + range(0xa1, 0xff) + '–—‘’“”•…‹›€™−≈≤≥→←↑↓';
const mona = source('mona');
const monaFont = readFileSync(join(mona, 'files/mona-sans-latin-wdth-normal.woff2'));
for (const [file, name, axes] of [
  ['mona-sans-text.woff2', 'Voxigon Text', { wdth: 100, wght: { min: 400, max: 700 } }],
  ['mona-sans-display.woff2', 'Voxigon Display', { wdth: 116, wght: 600 }],
] as const) {
  const data = await cut(monaFont, latin, name, axes);
  writeFileSync(join(app, file), data);
  report(file, data);
}
copyFileSync(join(mona, 'LICENSE'), join(app, 'mona-sans.LICENSE.txt'));

// Headlines of the public pages, as the first view of the front page has them in the studio (the sets
// `seed` and `wide`, bold). The name of a file changes with its content, so browsers can keep it
mkdirSync(site, { recursive: true });
for (const f of readdirSync(site)) if (f.startsWith('headline-')) rmSync(join(site, f));
const seed = source('seed');
const pretendard = source('pretendard');
interface Cut {
  font: string;
  licence: string;
  axes?: Axes;
  /** Only the letters that a page takes from the Latin family. */
  latin?: boolean;
  widths?: Record<string, number>;
}
const wide: Cut = {
  font: join(mona, 'files/mona-sans-latin-wdth-normal.woff2'),
  licence: join(mona, 'LICENSE'),
  axes: { wdth: 112, wght: 640 },
};
const HEADLINES: Record<UiLocale, Cut[]> = {
  ja: [
    {
      font: join(seed, '700Bold/LINESeedJP_700Bold.ttf'),
      licence: join(seed, 'LICENSE_FONT'),
      // As wide as a kanji they tear a large line apart
      widths: { '、': 0.56, '。': 0.56 },
    },
  ],
  en: [wide],
  ko: [
    { ...wide, latin: true },
    {
      font: join(pretendard, 'dist/public/variable/PretendardVariable.ttf'),
      licence: join(pretendard, 'dist/LICENSE.txt'),
      axes: { wght: 700 },
    },
  ],
};
const percent = (n: number) => `${+(n * 100).toFixed(2)}%`;
const lines: string[] = [];
const faces: string[] = [];
for (const locale of UI_LOCALES) {
  const letters = headlineLetters(locale);
  const cuts = HEADLINES[locale];
  const urls: string[] = [];
  for (const { font, licence, axes, latin, widths } of cuts) {
    const own = [...letters].filter(
      (l) => cuts.length === 1 || isLatinIn(locale, l.codePointAt(0)!) === !!latin,
    );
    const data = await cut(readFileSync(font), own.join(''), 'Voxigon Headline', axes, { widths });
    const name = latin ? `headline-${locale}-latin` : `headline-${locale}`;
    const file = `${name}-${createHash('sha256').update(data).digest('hex').slice(0, 10)}.woff2`;
    writeFileSync(join(site, file), data);
    copyFileSync(licence, join(site, `${name}.LICENSE.txt`));
    urls.push(`/fonts/${file}`);
    const range = unicodeRange(rangesOf(own.map((l) => l.codePointAt(0)!)));
    // One weight for all: without the range browsers would thicken it for bold text
    faces.push(`@font-face {
  font-family: 'Voxigon Headline ${locale}';
  src: url('/fonts/${file}') format('woff2');
  font-weight: 100 900;
  font-display: swap;
  ascent-override: ${percent(ABOVE)};
  descent-override: ${percent(BELOW)};
  line-gap-override: 0%;${cuts.length > 1 ? `\n  unicode-range: ${range};` : ''}
}`);
    report(file, data);
  }
  lines.push(
    `  ${locale}: { urls: ${JSON.stringify(urls)}, letters: ${JSON.stringify(letters)} },`,
  );
}
const list = here('../src/marketing/headline-fonts.ts');
writeFileSync(
  list,
  `// Written by \`pnpm fonts:build\`. Do not edit.
import type { UiLocale } from '@/i18n/locales';

/** The headline typeface of each language, with exactly the letters of its headlines. */
export const HEADLINE_FONTS: Record<UiLocale, { urls: string[]; letters: string }> = {
${lines.join('\n')}
};
`,
);
writeFileSync(
  here('../src/marketing/headline-fonts.css'),
  `/* Written by \`pnpm fonts:build\`. Do not edit. */\n${faces.join('\n')}\n`,
);
execFileSync('pnpm', [
  'exec',
  'prettier',
  '--write',
  list,
  here('../src/marketing/headline-fonts.css'),
]);
