/**
 * Cuts the open-licensed typefaces down to the characters voxigon uses and writes them to src/fonts.
 *
 *   npx tsx scripts/build-fonts.ts [cache directory]
 *
 * The results are committed, so neither the build nor CI needs the originals.
 *
 * Sources (SIL Open Font License 1.1, licence texts next to the results):
 *   Mona Sans      @fontsource-variable/mona-sans
 */
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import subsetFont from 'subset-font';

const PACKAGES = {
  mona: '@fontsource-variable/mona-sans@5.3.1',
};

const out = fileURLToPath(new URL('../src/fonts', import.meta.url));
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

async function write(
  file: string,
  font: Buffer,
  text: string,
  variationAxes: Record<string, number | { min: number; max: number }>,
) {
  const data = await subsetFont(font, text, { targetFormat: 'woff2', variationAxes });
  writeFileSync(join(out, file), data);
  console.log(`${file}  ${(data.length / 1024).toFixed(1)} KB`);
}

mkdirSync(out, { recursive: true });

// Latin: one file for text and controls, one for headlines (wide and semibold, like the wordmark)
const latin = range(0x20, 0x7e) + range(0xa1, 0xff) + '–—‘’“”•…‹›€™−≈≤≥→←↑↓';
const mona = source('mona');
const monaFont = readFileSync(join(mona, 'files/mona-sans-latin-wdth-normal.woff2'));
await write('mona-sans-text.woff2', monaFont, latin, { wdth: 100, wght: { min: 400, max: 700 } });
await write('mona-sans-display.woff2', monaFont, latin, { wdth: 116, wght: 600 });
copyFileSync(join(mona, 'LICENSE'), join(out, 'mona-sans.LICENSE.txt'));
