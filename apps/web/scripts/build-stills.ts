/**
 * Draws the pictures in public/studio (objects, materials, light, finished sets) and the first views
 * of the templates in public/stills/templates. They come from the engine of the sites, so what one
 * picks from is what one gets. Run it again after a change to the catalog, the materials, the light
 * or a template:
 *
 *   pnpm stills:build [objects|materials|lights|sets|templates …]
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import sharp from 'sharp';
import { STILL_KINDS, type StillKind } from '../src/site-renderer/scene/stills';
import type { TemplateKey } from '../src/templates';
import type { PictureKind } from './stills/page';

type Stills = {
  keys: Record<PictureKind, readonly string[]>;
  render(kind: PictureKind, key: string): Promise<string>;
  templates: readonly TemplateKey[];
  template(
    key: TemplateKey,
    kind: StillKind,
  ): Promise<{ source: string; size: number[]; url: string }>;
};
/** Twice the size at which the studio shows them. */
const WIDTH: Record<PictureKind, number> = { objects: 176, materials: 128, lights: 128, sets: 256 };

const wanted = process.argv.slice(2) as (PictureKind | 'templates')[];
const asked = (kind: PictureKind | 'templates') => !wanted.length || wanted.includes(kind);
const bytesOf = (url: string) => Buffer.from(url.split(',')[1]!, 'base64');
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
for (const kind of (Object.keys(keys) as PictureKind[]).filter(asked)) {
  await mkdir(path.join(out, kind), { recursive: true });
  for (const key of keys[kind]) {
    const url = await page.evaluate(
      ([k, name]) =>
        (window as unknown as { stills: Stills }).stills.render(k as PictureKind, name as string),
      [kind, key],
    );
    const picture = await sharp(bytesOf(url))
      .resize({ width: WIDTH[kind] })
      .webp({ quality: 82 })
      .toBuffer();
    bytes += picture.length;
    await writeFile(path.join(out, kind, `${key}.webp`), picture);
  }
  console.log(kind, keys[kind].length);
}
if (asked('templates')) {
  const dir = path.resolve('public/stills/templates');
  await mkdir(dir, { recursive: true });
  for (const f of await readdir(dir)) await rm(path.join(dir, f));
  const templates = await page.evaluate(
    () => (window as unknown as { stills: Stills }).stills.templates,
  );
  const lines: string[] = [];
  for (const key of templates) {
    const hashes: string[] = [];
    for (const kind of STILL_KINDS) {
      const { source, size, url } = await page.evaluate(
        ([k, name]) =>
          (window as unknown as { stills: Stills }).stills.template(
            k as TemplateKey,
            name as StillKind,
          ),
        [key, kind],
      );
      const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
      const picture = await sharp(bytesOf(url))
        .webp({ quality: 92, smartSubsample: true, effort: 6 })
        .toBuffer();
      bytes += picture.length;
      await writeFile(path.join(dir, `${key}-${kind}-${hash}.webp`), picture);
      hashes.push(`${kind}: ['${hash}', ${size.join(', ')}]`);
    }
    lines.push(`  ${key}: { ${hashes.join(', ')} },`);
  }
  await writeFile(
    path.resolve('src/templates/stills.ts'),
    `// Written by \`pnpm stills:build templates\`. Do not edit.
import type { Still, StillKind } from '@/site-renderer/scene/stills';
import type { TemplateKey } from './index';

/** What the pictures in public/stills/templates were made from, and their sizes. */
export const TEMPLATE_STILLS: Record<
  TemplateKey,
  Record<StillKind, [hash: string, width: number, height: number]>
> = {
${lines.join('\n')}
};

export function templateStill(key: TemplateKey, kind: StillKind): Still {
  const [hash, width, height] = TEMPLATE_STILLS[key][kind];
  return { url: \`/stills/templates/\${key}-\${kind}-\${hash}.webp\`, width, height };
}
`,
  );
  console.log('templates', templates.length);
}
await browser.close();
console.log(`${Math.round(bytes / 1024)} KB`);
