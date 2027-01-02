import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  defaultLang,
  SITE_LANGS,
  type SiteDocument,
  type SiteLang,
  type SYSTEM_FONTS,
} from '@mirai/site-schema';
import sharp, { type Color } from 'sharp';
import { detectMedia } from '@/lib/files/media';
import { isWebFont, nearestWeight, partsOf, weightsOf, type WebFont } from '@/site-renderer/fonts';
import { initialIcon, type InitialIcon } from '@/site-renderer/icon';
import { answersFor, cutFor } from '../fonts/css';
import type { FontLibrary } from '../fonts/library';
import { outlineOf, type Outline } from '../fonts/outline';
import { log } from '../log';
import { iconProblem } from './checks';
import { MAX_INPUT_PIXELS } from './images';

/**
 * The icon of a published site: the picture its owner has chosen, or else the first letter of its name.
 *
 * Browsers ask every site for one. Without it the tab shows an empty page, and each visit leaves an error
 * for a file that is not there.
 */
export interface SiteIcon {
  /** For tabs, bookmarks and search results. Search engines want a multiple of 48 pixels. */
  tab: Buffer;
  /** For the home screen of a phone, which cuts the corners by itself and shows no transparency. */
  touch: Buffer;
}
export const ICON_SIZES = { tab: 96, touch: 180 } as const;

/** Of the square. The letter of the home screen has more room around it, as the icons next to it have. */
const LETTER = { tab: 0.62, touch: 0.5 };
const CORNER = { tab: 22, touch: 0 };
const PNG = { compressionLevel: 9 } as const;

/** Our typefaces that look like those of the devices. A server has none of these. */
const LIKE: Record<(typeof SYSTEM_FONTS)[number], WebFont> = {
  gothic: 'seed',
  mincho: 'shippori',
  rounded: 'maru',
};
/** It has the most characters. */
const LAST: WebFont = 'noto';

async function shapeOf(
  { letter, font, weight }: InitialIcon,
  own: SiteLang,
  library: FontLibrary,
): Promise<Outline | undefined> {
  const code = letter?.codePointAt(0);
  if (code === undefined) return undefined;
  const chosen = isWebFont(font) ? font : LIKE[font];
  const places = [[chosen, own], ...SITE_LANGS.map((lang) => [LAST, lang] as const)] as const;
  for (const [set, lang] of places) {
    const page = { lang, own: lang };
    const cut = nearestWeight(weightsOf(set, lang), weight);
    for (const part of partsOf(set, page)) {
      const face = cutFor(part.family, cut);
      if (!answersFor(part, page, code) || !(await library.letters(face)).has(code)) continue;
      const shape = outlineOf(await library.cut(face, [code]), code);
      if (shape) return shape;
    }
  }
  return undefined;
}

/** The letter in the middle of the square, by what one sees of it and not by the room it takes in a text. */
export function initialSvg(
  { background, color }: Pick<InitialIcon, 'background' | 'color'>,
  shape: Outline | undefined,
  kind: keyof SiteIcon,
): string {
  let mark = `<circle cx="50" cy="50" r="18" fill="${color}"/>`;
  if (shape) {
    const { path, left, bottom, right, top } = shape;
    const scale = (100 * LETTER[kind]) / Math.max(right - left, top - bottom);
    const x = 50 - (scale * (left + right)) / 2;
    const y = 50 + (scale * (bottom + top)) / 2;
    mark = `<path transform="translate(${x} ${y}) scale(${scale} ${-scale})" fill="${color}" d="${path}"/>`;
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON_SIZES[kind]}" height="${ICON_SIZES[kind]}" viewBox="0 0 100 100">` +
    `<rect width="100" height="100" rx="${CORNER[kind]}" fill="${background}"/>${mark}</svg>`
  );
}

async function fromName(doc: SiteDocument, library: FontLibrary): Promise<SiteIcon> {
  const own = defaultLang(doc);
  const icon = initialIcon(doc, own);
  const shape = await shapeOf(icon, own, library);
  const draw = (kind: keyof SiteIcon) =>
    sharp(Buffer.from(initialSvg(icon, shape, kind)))
      .png(PNG)
      .toBuffer();
  return { tab: await draw('tab'), touch: await draw('touch') };
}

/** Most drawings take a tenth of a second. */
const DRAWING_MS = 10_000;
/** A drawing says how large it wants to be, often no more than 24 pixels, and stays sharp at any size. */
const DRAWING = `
  const { default: sharp } = await import(process.argv[1]);
  const parts = [];
  for await (const part of process.stdin) parts.push(part);
  const svg = Buffer.concat(parts);
  const { width = 1, height = 1 } = await sharp(svg, { limitInputPixels: false }).metadata();
  const density = (72 * ${ICON_SIZES.touch}) / Math.max(width, height);
  process.stdout.write(
    await sharp(svg, { density: Math.min(2400, Math.max(1, density)), limitInputPixels: 1e6 })
      .png()
      .toBuffer(),
  );
`;

/**
 * Turns an SVG into a PNG that fits the largest icon.
 *
 * A few hundred bytes can describe a drawing that takes hours, and nothing ends it: neither the time limit of sharp nor
 * that of the job, while it keeps one of the few threads busy that everything else needs for files and names. So it is
 * made in a process of its own, which can be ended, and which is told none of our secrets.
 */
export async function drawSvg(svg: Buffer, timeout = DRAWING_MS): Promise<Buffer> {
  const library = pathToFileURL(createRequire(import.meta.url).resolve('sharp')).href;
  const drawing = promisify(execFile)(
    process.execPath,
    ['--input-type=module', '--eval', DRAWING, library],
    {
      encoding: 'buffer',
      env: { NODE_ENV: 'production' },
      killSignal: 'SIGKILL',
      maxBuffer: 8 * 1024 * 1024,
      timeout,
    },
  );
  // If it ends before it has read everything, that is reported below
  drawing.child.stdin?.on('error', () => undefined).end(svg);
  try {
    return (await drawing).stdout;
  } catch (err) {
    const { killed, stderr } = err as { killed?: boolean; stderr?: Buffer };
    // The message of Node.js begins with the whole program
    const reason = killed ? 'takes too long' : /^\w*Error: .*/m.exec(String(stderr))?.[0];
    throw new Error(`the drawing failed: ${reason ?? 'no reason given'}`);
  }
}

async function fromPicture(file: Buffer, behind: string): Promise<SiteIcon> {
  const media = detectMedia(file);
  if (media?.kind !== 'image') throw new Error('not a picture');
  let body = file;
  if (media.contentType === 'image/svg+xml') {
    const problem = iconProblem(file);
    if (problem) throw new Error(problem);
    body = await drawSvg(file);
  }
  const fitted = (kind: keyof SiteIcon, background: Color) =>
    sharp(body, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize(ICON_SIZES[kind], ICON_SIZES[kind], { fit: 'contain', background })
      .png(PNG);
  return {
    tab: await fitted('tab', { r: 0, g: 0, b: 0, alpha: 0 }).toBuffer(),
    // Behind what is transparent in the picture, and around it if it is not square
    touch: await fitted('touch', behind).flatten({ background: behind }).toBuffer(),
  };
}

/** Never fails: a site without its icon is still a site. */
export async function siteIcon(input: {
  doc: SiteDocument;
  /** The picture chosen for it. */
  picture?: () => Promise<Buffer | null | undefined>;
  fonts: () => Promise<FontLibrary>;
}): Promise<SiteIcon | null> {
  const { doc, picture, fonts } = input;
  try {
    const body = await picture?.();
    if (body) return await fromPicture(body, doc.theme.colors.background);
  } catch (err) {
    log.warn('picture of the site icon left out', { err: String(err) });
  }
  try {
    return await fromName(doc, await fonts());
  } catch (err) {
    log.warn('site icon left out', { err: String(err) });
    return null;
  }
}
