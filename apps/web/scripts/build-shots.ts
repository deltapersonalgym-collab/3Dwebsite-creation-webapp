/**
 * Photographs the running app where a picture has to stand for it: what a shared link shows (the front
 * page and each template, 1200×630) and the editor on the front page of phones and tablets. Run it again
 * after a change to one of these views, look at the pictures, and commit them:
 *
 *   pnpm shots:build http://127.0.0.1:3000 [home|templates|studio …]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type BrowserContextOptions, type Page } from '@playwright/test';
import sharp from 'sharp';
import { INTL_LOCALE, UI_LOCALES, type UiLocale } from '../src/i18n/locales';
import { SHARE_SHOTS, STUDIO_SHOTS, type ShareShot, type StudioShot } from '../src/marketing/shots';
import { buildTemplate, TEMPLATE_KEYS } from '../src/templates';

const PARTS = ['home', 'templates', 'studio'] as const;
type Part = (typeof PARTS)[number];
const [address, ...wanted] = process.argv.slice(2);
if (!address || wanted.some((w) => !PARTS.includes(w as Part))) {
  console.error(`pnpm shots:build <address of the running app> [${PARTS.join('|')} …]`);
  process.exit(1);
}
const asked = (part: Part) => !wanted.length || wanted.includes(part);
const OUT = path.resolve('public/stills');
const FILE = path.resolve('src/marketing/shots.ts');
/** The format that the services which show links agree on. */
const SHARE = { width: 1200, height: 630 };
/** The template that the front page opens in the editor, and the object that is selected in it. */
const SAMPLE = 'shop';
/** As many pages at a time as the processor can draw without one waiting too long for its turn. */
const AT_ONCE = 2;

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

/** Opens a page as it stands still, drawn as well as on a good computer. */
async function open(
  locale: UiLocale,
  at: string,
  css: string,
  options: BrowserContextOptions,
): Promise<Page> {
  const context = await browser.newContext({
    baseURL: address,
    locale: INTL_LOCALE[locale],
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
    // A production build refuses the style below, and its bars would stay in the picture
    bypassCSP: true,
    ...options,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error(at, e.message));
  await page.addInitScript((css) => {
    addEventListener('DOMContentLoaded', () => {
      document.documentElement.dataset.voxigonQuality = 'high';
      const style = document.createElement('style');
      style.textContent = `nextjs-portal { display: none !important; } ${css}`;
      document.head.append(style);
    });
  }, css);
  const answer = await page.goto(at, { waitUntil: 'load' });
  if (!answer?.ok()) throw new Error(`${at} answered ${answer?.status()}`);
  await page.locator('[data-scene-state="ready"]').first().waitFor({ timeout: 90_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2500);
  return page;
}

const hashOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex').slice(0, 12);

async function share(name: ShareShot, locale: UiLocale, at: string, css: string) {
  const page = await open(locale, at, css, {
    viewport: SHARE,
    // Without a mouse the front page is its first view alone, not the way to the editor
    ...(name === 'home' ? { hasTouch: true, isMobile: true } : {}),
  });
  const shot = await page.screenshot();
  await page.context().close();
  // JPEG, because not every service takes WebP
  const picture = await sharp(shot)
    .resize(SHARE.width, SHARE.height)
    .jpeg({ quality: 86, mozjpeg: true, chromaSubsampling: '4:4:4' })
    .toBuffer();
  SHARE_SHOTS[name][locale] = hashOf(picture);
  await writeFile(path.join(OUT, 'share', `${name}-${locale}-${hashOf(picture)}.jpg`), picture);
  return picture.length;
}

async function studio(kind: StudioShot, locale: UiLocale) {
  const phone = kind === 'phone';
  const viewport = phone ? { width: 390, height: 740 } : { width: 1280, height: 800 };
  const page = await open(
    locale,
    `/try?template=${SAMPLE}&lang=${locale}`,
    '.vx-hint { display: none !important; }',
    { viewport, hasTouch: phone, isMobile: phone },
  );
  await page.locator('.vx-studio[data-ready]').waitFor();
  const { scene } = buildTemplate(SAMPLE, { name: '-', lang: locale }).pages[0]!;
  const { name = '' } = scene!.objects!.find(
    (o) => o.source.kind === 'catalog' && o.source.key === 'can',
  )!;
  const bar = page.locator('.vx-actionbar', { hasText: name });
  if (phone) {
    // There is no list of objects beside the page. The one we want lies right of the middle
    const area = (await page.locator('.site-scene__canvas').first().boundingBox())!;
    for (let i = 0; i < 24 && !(await bar.isVisible()); i++) {
      await page.touchscreen.tap(
        area.x + area.width * (0.56 + (i % 4) * 0.03),
        area.y + area.height * (0.34 + Math.floor(i / 4) * 0.03),
      );
      await page.waitForTimeout(400);
    }
  } else {
    await page.locator('.vx-rows--scene .vx-twisty').first().click();
    await page.locator('.vx-rows--scene [data-layer-row]', { hasText: name }).click();
  }
  await bar.waitFor({ timeout: 5_000 });
  await page.waitForTimeout(1500);
  const picture = await sharp(await page.screenshot())
    .webp({ quality: 86, smartSubsample: true, effort: 6 })
    .toBuffer();
  await page.context().close();
  STUDIO_SHOTS[kind][locale] = [hashOf(picture), viewport.width, viewport.height];
  await writeFile(path.join(OUT, 'studio', `${kind}-${locale}-${hashOf(picture)}.webp`), picture);
  return picture.length;
}

type Job = [what: string, run: () => Promise<number>];
const jobs: Job[] = UI_LOCALES.flatMap((locale): Job[] => [
  ...(asked('home')
    ? [
        [
          `share home ${locale}`,
          () =>
            share(
              'home',
              locale,
              `/${locale}`,
              // Nothing in a picture can be pressed
              ':is(.mk-top__pages, .mk-top__side) { visibility: hidden !important; } .home-stage .site-actions { display: none !important; }',
            ),
        ] as Job,
      ]
    : []),
  ...(asked('templates')
    ? TEMPLATE_KEYS.map(
        (key): Job => [
          `share ${key} ${locale}`,
          () =>
            share(
              key,
              locale,
              `/${locale}/templates/${key}`,
              '.demo-bar { display: none !important; } .demo { --demo-bar: 0px !important; }',
            ),
        ],
      )
    : []),
  ...(asked('studio')
    ? (['phone', 'wide'] as const).map(
        (kind): Job => [`studio ${kind} ${locale}`, () => studio(kind, locale)],
      )
    : []),
]);

await Promise.all(
  ['share', 'studio'].map((dir) => mkdir(path.join(OUT, dir), { recursive: true })),
);
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift())
      console.log(job[0], `${Math.round((await job[1]()) / 1024)} KB`);
  }),
);
await browser.close();

const source = `// Written by \`pnpm shots:build\`. Do not edit.
import type { UiLocale } from '@/i18n/locales';
import type { TemplateKey } from '@/templates';

export type ShareShot = 'home' | TemplateKey;
export type StudioShot = 'phone' | 'wide';

/** What a shared link shows: the hashes in the names of the files in public/stills/share. */
export const SHARE_SHOTS: Record<ShareShot, Record<UiLocale, string>> = ${JSON.stringify(SHARE_SHOTS)};

/** The editor, with an object selected. */
export const STUDIO_SHOTS: Record<StudioShot, Record<UiLocale, [hash: string, width: number, height: number]>> = ${JSON.stringify(STUDIO_SHOTS)};

export const shareShot = (name: ShareShot, locale: UiLocale) => ({
  url: \`/stills/share/\${name}-\${locale}-\${SHARE_SHOTS[name][locale]}.jpg\`,
  width: ${SHARE.width},
  height: ${SHARE.height},
});

export function studioShot(name: StudioShot, locale: UiLocale) {
  const [hash, width, height] = STUDIO_SHOTS[name][locale];
  return { url: \`/stills/studio/\${name}-\${locale}-\${hash}.webp\`, width, height };
}
`;
await writeFile(FILE, source);
execFileSync('pnpm', ['exec', 'prettier', '--write', FILE]);

// Whatever the list does not name any more is from an earlier time
const kept = new Set([
  ...Object.entries(SHARE_SHOTS).flatMap(([n, by]) =>
    Object.entries(by).map(([l, h]) => `share/${n}-${l}-${h}.jpg`),
  ),
  ...Object.entries(STUDIO_SHOTS).flatMap(([n, by]) =>
    Object.entries(by).map(([l, [h]]) => `studio/${n}-${l}-${h}.webp`),
  ),
]);
for (const dir of ['share', 'studio'])
  for (const f of await readdir(path.join(OUT, dir)))
    if (!kept.has(`${dir}/${f}`)) await rm(path.join(OUT, dir, f));
