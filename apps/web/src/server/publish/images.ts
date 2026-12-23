/**
 * 公開版の画像の幅違いの版（M10。R11 の LCP）。
 *
 * 公開のジョブで、参照された写真（JPEG・PNG・WebP）から元より小さい幅の版を作り、`srcset` で端末に合う大きさを
 * 選ばせる。利用者がカメラの写真（数MB）をそのまま載せても、スマホでは画面に合う大きさだけを読む。
 * - 幅は IMAGE_VARIANT_WIDTHS のうち元より小さいもの。形式は元と同じ（古いブラウザでも表示できる）。
 * - 向き（EXIF の Orientation）を反映し、位置情報などのメタデータは残さない（sharp の既定）。
 * - 元より容量が大きくなった版は使わない。動く画像（複数のフレーム）は作らない。
 * - 作った版と元の大きさは `public/<組織ID>/<sha256>.variants.json` に残し、次の公開では作り直さない。
 * - 作れなかったとき（壊れた画像など）は元の画像だけで公開する（公開は止めない）。
 */
import sharp from 'sharp';
import type { ObjectStorage } from '../storage';

export const IMAGE_VARIANT_WIDTHS = [480, 800, 1200, 1600] as const;
const RESIZABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** 展開後の画素数の上限（1億画素。1億画素を超える写真は版を作らずに元のまま） */
export const MAX_INPUT_PIXELS = 100_000_000;
const INDEX_VERSION = 1;

export interface ImageVariantFile {
  width: number;
  /** /_m/a/ の下のファイル名 */
  name: string;
  size: number;
}

export interface ImageVariantIndex {
  v: number;
  /** 向きを反映した元の画像の幅・高さ */
  width: number;
  height: number;
  files: ImageVariantFile[];
}

export const canMakeVariants = (contentType: string) => RESIZABLE.has(contentType);

/** 元の画像から幅の違う版を作る（保存はしない） */
export async function makeImageVariants(
  body: Buffer,
  contentType: string,
): Promise<{ width: number; height: number; variants: { width: number; body: Buffer }[] } | null> {
  if (!RESIZABLE.has(contentType)) return null;
  const meta = await sharp(body, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  if (!meta.width || !meta.height || (meta.pages ?? 1) > 1) return null;
  const turned = (meta.orientation ?? 1) >= 5;
  const width = turned ? meta.height : meta.width;
  const height = turned ? meta.width : meta.height;
  const variants: { width: number; body: Buffer }[] = [];
  for (const w of IMAGE_VARIANT_WIDTHS) {
    if (w >= width) break;
    const img = sharp(body, { limitInputPixels: MAX_INPUT_PIXELS }).rotate().resize({ width: w });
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

/**
 * 公開に使う画像の版を用意する（すでに作ってあれば一覧を読むだけ）。
 * original は版を作るときだけ呼ぶ（元のファイルの読み込みを省く）。
 */
export async function ensureImageVariants(input: {
  storage: ObjectStorage;
  orgId: string;
  sha256: string;
  ext: string;
  contentType: string;
  size: number;
  original: () => Promise<Buffer | null>;
}): Promise<ImageVariantIndex | null> {
  const { storage, orgId, sha256, ext, contentType } = input;
  if (!canMakeVariants(contentType)) return null;
  const indexKey = `public/${orgId}/${sha256}.variants.json`;
  const saved = await storage.get(indexKey);
  if (saved) {
    try {
      const index = JSON.parse(Buffer.from(saved.body).toString('utf8')) as ImageVariantIndex;
      if (index.v === INDEX_VERSION) return index;
    } catch {
      // 読めない一覧は作り直す
    }
  }
  const body = await input.original();
  if (!body) return null;
  const made = await makeImageVariants(body, contentType);
  if (!made) return null;
  const index: ImageVariantIndex = {
    v: INDEX_VERSION,
    width: made.width,
    height: made.height,
    files: [],
  };
  for (const v of made.variants) {
    if (v.body.length >= input.size) continue;
    const name = `${sha256}-w${v.width}.${ext}`;
    await storage.put(`public/${orgId}/${name}`, v.body, contentType);
    index.files.push({ width: v.width, name, size: v.body.length });
  }
  await storage.put(indexKey, Buffer.from(JSON.stringify(index)), 'application/json');
  return index;
}

/** Lists in the workspace show pictures at 240 px at most, so this is enough for sharp screens */
const THUMBNAIL_SIZE = 480;
export const THUMBNAIL_TYPE = 'image/webp';
export const thumbnailKey = (storageKey: string) => `${storageKey}.thumb.webp`;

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

/** srcset の値（版がなければ null）。最後に元の画像を幅つきで入れる */
export function srcSetFor(index: ImageVariantIndex | null, originalPath: string): string | null {
  if (!index || index.files.length === 0) return null;
  return [
    ...index.files.map((f) => `/_m/a/${f.name} ${f.width}w`),
    `${originalPath} ${index.width}w`,
  ].join(', ');
}
