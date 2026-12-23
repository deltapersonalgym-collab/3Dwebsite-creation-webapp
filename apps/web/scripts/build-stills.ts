/**
 * Draws the pictures in public/studio (objects, materials, light, finished sets), the first views of
 * the templates in public/stills/templates and the pictures of voxigon's front page in public/stills/home.
 * They come from the engine of the sites, so what one picks from is what one gets. Run it again after a
 * change to the catalog, the materials, the light, a template or the front page:
 *
 *   pnpm stills:build [objects|materials|lights|sets|templates|home …]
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
  template(key: TemplateKey, kind: StillKind): Promise<View>;
  home(kind: StillKind): Promise<View>;
  sample(size: number): Promise<View>;
  pictures(kind: StillKind, picture: View): Promise<View>;
  closing(kind: StillKind): Promise<View>;
};
type View = { source: string; size: number[]; url: string };
/** Twice the size at which the studio shows them. */
const WIDTH: Record<PictureKind, number> = { objects: 176, materials: 128, lights: 128, sets: 256 };

type Part = PictureKind | 'templates' | 'home';
const wanted = process.argv.slice(2) as Part[];
const asked = (part: Part) => !wanted.length || wanted.includes(part);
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

async function emptied(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  for (const f of await readdir(dir)) await rm(path.join(dir, f));
  return path.resolve(dir);
}
/** Saves a first view under a name that changes with what it was made from. Returns its entry. */
async function keep(dir: string, name: string, { source, size, url }: View): Promise<string> {
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
  const picture = await sharp(bytesOf(url))
    .webp({ quality: 92, smartSubsample: true, effort: 6 })
    .toBuffer();
  bytes += picture.length;
  await writeFile(path.join(dir, `${name}-${hash}.webp`), picture);
  return `['${hash}', ${size.join(', ')}]`;
}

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
  const dir = await emptied('public/stills/templates');
  const templates = await page.evaluate(
    () => (window as unknown as { stills: Stills }).stills.templates,
  );
  const lines: string[] = [];
  for (const key of templates) {
    const hashes: string[] = [];
    for (const kind of STILL_KINDS) {
      const view = await page.evaluate(
        ([k, name]) =>
          (window as unknown as { stills: Stills }).stills.template(
            k as TemplateKey,
            name as StillKind,
          ),
        [key, kind],
      );
      hashes.push(`${kind}: ${await keep(dir, `${key}-${kind}`, view)}`);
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
if (asked('home')) {
  const dir = await emptied('public/stills/home');
  const lines: string[] = [];
  for (const kind of STILL_KINDS) {
    const view = await page.evaluate(
      (name) => (window as unknown as { stills: Stills }).stills.home(name as StillKind),
      kind,
    );
    lines.push(`  ${kind}: ${await keep(dir, kind, view)},`);
  }
  const sample = await page.evaluate(
    (size) => (window as unknown as { stills: Stills }).stills.sample(size),
    1400,
  );
  lines.push(`  sample: ${await keep(dir, 'sample', sample)},`);
  for (const kind of STILL_KINDS) {
    const view = await page.evaluate(
      ([name, picture]) =>
        (window as unknown as { stills: Stills }).stills.pictures(
          name as StillKind,
          picture as View,
        ),
      [kind, sample] as const,
    );
    lines.push(`  'pictures-${kind}': ${await keep(dir, `pictures-${kind}`, view)},`);
  }
  for (const kind of STILL_KINDS) {
    const view = await page.evaluate(
      (name) => (window as unknown as { stills: Stills }).stills.closing(name as StillKind),
      kind,
    );
    lines.push(`  'closing-${kind}': ${await keep(dir, `closing-${kind}`, view)},`);
  }
  await writeFile(
    path.resolve('src/marketing/stills.ts'),
    `// Written by \`pnpm stills:build home\`. Do not edit.
import type { Still, StillKind } from '@/site-renderer/scene/stills';

/** The first view, the sample picture, the first of the objects that carry it, and the last view. */
export type HomeStill = StillKind | 'sample' | \`\${'pictures' | 'closing'}-\${StillKind}\`;

/** What the pictures in public/stills/home were made from, and their sizes. */
export const HOME_STILLS: Record<HomeStill, [hash: string, width: number, height: number]> = {
${lines.join('\n')}
};

export function homeStill(name: HomeStill): Still {
  const [hash, width, height] = HOME_STILLS[name];
  return { url: \`/stills/home/\${name}-\${hash}.webp\`, width, height };
}
`,
  );
  console.log('home', lines.length);
}
await browser.close();
console.log(`${Math.round(bytes / 1024)} KB`);
