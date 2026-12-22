/**
 * Draws the pictures in public/studio: objects, materials, light and finished sets. They come from
 * the engine of the sites, so what one picks from is what one gets. Run it again after a change to
 * the catalog, the materials or the light:
 *
 *   pnpm stills:build [objects|materials|lights|sets …]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import sharp from 'sharp';
import type { StillKind } from './stills/page';

type Stills = {
  keys: Record<StillKind, readonly string[]>;
  render(kind: StillKind, key: string): Promise<string>;
};
/** Twice the size at which the studio shows them. */
const WIDTH: Record<StillKind, number> = { objects: 176, materials: 128, lights: 128, sets: 256 };

const wanted = process.argv.slice(2) as StillKind[];
const out = path.resolve('public/studio');
const { outputFiles } = await build({
  entryPoints: ['scripts/stills/page.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  tsconfig: 'tsconfig.json',
  logLevel: 'warning',
});
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
page.on('pageerror', (e) => console.error(e.message));
// Served from an address of its own, which the loaders of the engine need. Nothing leaves the machine
await page.route('**/*', (route) =>
  route.request().url().endsWith('/page.js')
    ? route.fulfill({ contentType: 'text/javascript', body: outputFiles[0]!.text })
    : route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>stills</title><script type="module" src="/page.js"></script>',
      }),
);
await page.goto('http://stills.invalid/');
await page.waitForFunction(() => 'stills' in window);
const keys = await page.evaluate(() => (window as unknown as { stills: Stills }).stills.keys);
let bytes = 0;
for (const kind of (Object.keys(keys) as StillKind[]).filter(
  (k) => !wanted.length || wanted.includes(k),
)) {
  await mkdir(path.join(out, kind), { recursive: true });
  for (const key of keys[kind]) {
    const url = await page.evaluate(
      ([k, name]) =>
        (window as unknown as { stills: Stills }).stills.render(k as StillKind, name as string),
      [kind, key],
    );
    const picture = await sharp(Buffer.from(url.split(',')[1]!, 'base64'))
      .resize({ width: WIDTH[kind] })
      .webp({ quality: 82 })
      .toBuffer();
    bytes += picture.length;
    await writeFile(path.join(out, kind, `${key}.webp`), picture);
  }
  console.log(kind, keys[kind].length);
}
await browser.close();
console.log(`${Math.round(bytes / 1024)} KB`);
