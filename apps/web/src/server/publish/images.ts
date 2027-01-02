/**
 * What people outside the organization get of its pictures.
 *
 * An original stays in the private storage, because it can tell where a photo was taken, when, and with which device. The
 * job that publishes makes a clean copy of it, and from photos (JPEG, PNG, WebP) also smaller widths for `srcset`, so that
 * a phone never loads several megabytes from a camera.
 * - The clean copy has no metadata, lies the right way round, and is at most 3,200 px wide. A picture that needs no change
 *   keeps its pixels (metadata.ts): a logo stays sharp, and a photo as good as somebody has prepared it.
 * - The smaller widths are those of IMAGE_VARIANT_WIDTHS, in the same format, which old browsers know. One that would be a
 *   larger file than the picture itself is left out. Animations have none.
 * - Objects of the 3D get the picture at 1,600 px at most. A phone unpacks all of them into the memory of its graphics chip,
 *   where the pixels count and not the size of the file.
 * - `public/<org>/<sha256>.variants.json` lists what was made from an original. The next publication reads only that.
 * - A file from which nothing can be drawn is left out. It can hold notes all the same.
 */
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { log } from '../log';
import type { ObjectStorage } from '../storage';
import { isAnimatedPng, withoutMetadata } from './metadata';

export const IMAGE_VARIANT_WIDTHS = [480, 800, 1200, 1600] as const;
/** As much as large screens show of a picture that fills them */
const FULL_WIDTH = 3200;
/** As much as screens show of a picture that is on an object */
const TEXTURE_WIDTH = 1600;
const RESIZABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** SVG is not among them: it is a text, and taking something out could change the drawing */
const CLEANED = new Set([...RESIZABLE, 'image/gif', 'image/avif']);
/** 展開後の画素数の上限（1億画素）。超える写真は描き直さず、小さい幅の版も作らない */
export const MAX_INPUT_PIXELS = 100_000_000;
/** 1 had no clean copy: the original was published */
const INDEX_VERSION = 2;

export interface ImageVariantFile {
  width: number;
  /** /_m/a/ の下のファイル名 */
  name: string;
  size: number;
}

export interface ImageVariantIndex {
  v: number;
  /** The clean copy. Its name comes from its content, so an address never changes its picture */
  full: { name: string; sha256: string; size: number };
  /** Width of the clean copy. Null for pictures of which no smaller ones can be made */
  width: number | null;
  files: ImageVariantFile[];
  /** For objects of the 3D, if the clean copy is wider than they need */
  texture?: ImageVariantFile;
}

export const canMakeVariants = (contentType: string) => RESIZABLE.has(contentType);
export const canClean = (contentType: string) => CLEANED.has(contentType);

/** Null for animations: only their first frame could be drawn anew */
async function stillPicture(body: Buffer, contentType: string) {
  if (!RESIZABLE.has(contentType)) return null;
  const meta = await sharp(body, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  if (!meta.width || !meta.height || (meta.pages ?? 1) > 1) return null;
  if (contentType === 'image/png' && isAnimatedPng(body)) return null;
  const turned = (meta.orientation ?? 1) >= 5;
  const [width, height] = turned ? [meta.height, meta.width] : [meta.width, meta.height];
  return { width, height, meta };
}

/** The right way round, and without metadata: sharp leaves that out by itself */
const drawAnew = (body: Buffer, width: number) =>
  sharp(body, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize({ width, withoutEnlargement: true });

/** 元の画像から幅の違う版を作る（保存はしない） */
export async function makeImageVariants(
  body: Buffer,
  contentType: string,
): Promise<{ width: number; height: number; variants: { width: number; body: Buffer }[] } | null> {
  const picture = await stillPicture(body, contentType);
  if (!picture) return null;
  const { width, height } = picture;
  const variants: { width: number; body: Buffer }[] = [];
  for (const w of IMAGE_VARIANT_WIDTHS) {
    if (w >= width) break;
    const img = drawAnew(body, w);
    const out =
      contentType === 'image/jpeg'
        ? img.jpeg({ quality: 78, mozjpeg: true, progressive: true })
        : contentType === 'image/png'
          ? img.png({ compressionLevel: 9, adaptiveFiltering: true })
          : img.webp({ quality: 78 });
    variants.push({ width: w, body: await out.toBuffer() });
  }
  return { width, height, variants };
}

/** A photo loses a little each time it is saved. That is worth it only if it becomes this much smaller */
const WORTH_IT = 0.75;

/** The picture without its metadata. Null if nothing can be drawn from the file */
export async function makeCleanCopy(
  body: Buffer,
  contentType: string,
  widest = FULL_WIDTH,
): Promise<Buffer | null> {
  const same = await withoutMetadata(body, contentType);
  // A damaged photo keeps its size, and so does one with too many pixels
  const picture = await stillPicture(body, contentType).catch(() => null);
  if (!picture) return same;
  const { width, meta } = picture;
  const { orientation = 1, space, isPalette: palette } = meta;
  const needed = orientation > 1 || width > widest || space === 'cmyk';
  // Cameras write JPEGs several times as large as one that looks the same
  if (!needed && contentType !== 'image/jpeg') return same;
  const img = drawAnew(body, widest);
  // Phones and cameras know more colors than sRGB, and screens can show them. Print colors become sRGB
  if (space === 'srgb') img.keepIccProfile();
  const made = await (
    contentType === 'image/jpeg'
      ? img.jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true })
      : contentType === 'image/png'
        ? // A drawing with few colors keeps them: with all of them the file is twice as large
          img.png({ compressionLevel: 9, adaptiveFiltering: !palette, palette })
        : img.webp({ quality: 90, smartSubsample: true })
  )
    .toBuffer()
    .catch(() => null);
  if (!made || !same) return made ?? same;
  return needed || made.length < same.length * WORTH_IT ? made : same;
}

function readIndex(body: Buffer | undefined): ImageVariantIndex | null {
  try {
    const index = body && (JSON.parse(body.toString('utf8')) as ImageVariantIndex);
    return index?.v === INDEX_VERSION ? index : null;
  } catch {
    return null; // 読めない一覧は作り直す
  }
}

/**
 * 公開に使う画像の版を用意する（すでに作ってあれば一覧を読むだけ）。描けないファイルでは null。
 * original は版を作るときだけ呼ぶ（元のファイルの読み込みを省く）。
 */
export async function ensureImageVariants(input: {
  storage: ObjectStorage;
  orgId: string;
  sha256: string;
  ext: string;
  contentType: string;
  size: number;
  original: () => Promise<Buffer>;
  /** The clean copy, if there is one already */
  clean?: () => Promise<Buffer | undefined>;
}): Promise<ImageVariantIndex | null> {
  const { storage, orgId, sha256, ext, contentType } = input;
  const at = (name: string) => `public/${orgId}/${name}`;
  const indexKey = at(`${sha256}.variants.json`);
  const saved = readIndex((await storage.get(indexKey))?.body);
  // The files go with the sites of an organization. Then they are made again
  if (saved && (await storage.head(at(saved.full.name)))?.size === saved.full.size) return saved;
  const body = await input.original();
  const full = (await input.clean?.()) ?? (await makeCleanCopy(body, contentType));
  if (!full) return null;
  const made = await makeImageVariants(body, contentType).catch((err: unknown) => {
    log.warn('image variants failed', { sha256, err: String(err) });
    return null;
  });
  const hash = createHash('sha256').update(full).digest('hex');
  const index: ImageVariantIndex = {
    v: INDEX_VERSION,
    full: { name: `${hash}.${ext}`, sha256: hash, size: full.length },
    width: made && Math.min(made.width, FULL_WIDTH),
    files: [],
  };
  await storage.put(at(index.full.name), full, contentType);
  for (const v of made?.variants ?? []) {
    const smaller = v.body.length < Math.min(input.size, full.length);
    const texture = v.width === TEXTURE_WIDTH;
    if (!smaller && !texture) continue;
    const file = { width: v.width, name: `${sha256}-w${v.width}.${ext}`, size: v.body.length };
    await storage.put(at(file.name), v.body, contentType);
    if (smaller) index.files.push(file);
    if (texture) index.texture = file;
  }
  await storage.put(indexKey, Buffer.from(JSON.stringify(index)), 'application/json');
  return index;
}

/** Lists in the workspace show pictures at 240 px at most, so this is enough for sharp screens */
const THUMBNAIL_SIZE = 480;
export const THUMBNAIL_TYPE = 'image/webp';
export const thumbnailKey = (storageKey: string) => `${storageKey}.thumb.webp`;
/**
 * The clean copy that shared links show, and the one for objects of the 3D. If they are made in another way one day, they
 * need other names.
 */
export const cleanKey = (storageKey: string) => `${storageKey}.clean`;
export const textureKey = (storageKey: string) => `${storageKey}.texture`;
export const makeTexture = (body: Buffer, contentType: string) =>
  makeCleanCopy(body, contentType, TEXTURE_WIDTH);

/** A small picture without metadata. Null for animations and files that cannot be read. */
export async function makeThumbnail(body: Buffer): Promise<Buffer | null> {
  try {
    const img = sharp(body, { limitInputPixels: MAX_INPUT_PIXELS });
    if (((await img.metadata()).pages ?? 1) > 1) return null;
    return await img
      .rotate()
      .resize({
        width: THUMBNAIL_SIZE,
        height: THUMBNAIL_SIZE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 78 })
      .toBuffer();
  } catch {
    return null;
  }
}

/** srcset の値（版がなければ null）。最後に、画像そのもの（メタデータを除いた写し）を幅つきで入れる */
export function srcSetFor(index: ImageVariantIndex | null, fullPath: string): string | null {
  if (!index || index.files.length === 0) return null;
  return [
    ...index.files.map((f) => `/_m/a/${f.name} ${f.width}w`),
    `${fullPath} ${index.width}w`,
  ].join(', ');
}
