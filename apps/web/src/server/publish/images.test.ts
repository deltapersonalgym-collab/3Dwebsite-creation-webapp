import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { ObjectStorage } from '../storage';
import type { StoredObject } from '../storage/types';
import { ensureImageVariants, makeImageVariants, makeThumbnail, srcSetFor } from './images';

/** 試験用の写真（ノイズで JPEG の容量を実際の写真に近づける） */
async function photo(width: number, height: number, format: 'jpeg' | 'png' | 'webp' = 'jpeg') {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919 + (i >> 5) * 31) & 0xff;
  const img = sharp(raw, { raw: { width, height, channels: 3 } });
  return img[format]().toBuffer();
}

function memoryStorage() {
  const map = new Map<string, StoredObject>();
  const calls = { get: 0, put: 0 };
  const storage = {
    driver: 'local',
    async put(key: string, body: Buffer | Uint8Array, contentType: string) {
      calls.put += 1;
      map.set(key, { body: Buffer.from(body), contentType, size: body.length });
    },
    async get(key: string) {
      calls.get += 1;
      return map.get(key) ?? null;
    },
    async head(key: string) {
      const o = map.get(key);
      return o ? { contentType: o.contentType, size: o.size } : null;
    },
    async delete(key: string) {
      map.delete(key);
    },
  } as unknown as ObjectStorage;
  return { storage, map, calls };
}

describe('公開版の画像の幅違いの版（M10）', () => {
  it('元より小さい幅だけを同じ形式で作り、容量は元より小さい', async () => {
    const body = await photo(1300, 975);
    const made = (await makeImageVariants(body, 'image/jpeg'))!;
    expect(made.width).toBe(1300);
    expect(made.height).toBe(975);
    expect(made.variants.map((v) => v.width)).toEqual([480, 800, 1200]);
    for (const v of made.variants) {
      const meta = await sharp(v.body).metadata();
      expect(meta.format).toBe('jpeg');
      expect(meta.width).toBe(v.width);
      expect(v.body.length).toBeLessThan(body.length);
    }
    // PNG・WebP も同じ形式で作る
    const png = (await makeImageVariants(await photo(900, 600, 'png'), 'image/png'))!;
    expect(png.variants.map((v) => v.width)).toEqual([480, 800]);
    expect((await sharp(png.variants[0]!.body).metadata()).format).toBe('png');
    const webp = (await makeImageVariants(await photo(700, 500, 'webp'), 'image/webp'))!;
    expect((await sharp(webp.variants[0]!.body).metadata()).format).toBe('webp');
  });

  it('カメラの向き（EXIF）を反映し、位置情報などのメタデータは残さない', async () => {
    // 横長に保存し「90度回して表示」と記録した写真（縦向きで撮った写真と同じ）
    const tagged = await sharp(await photo(1000, 600))
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD0: { Make: 'test-camera' }, IFD3: { GPSLatitudeRef: 'N' } })
      .jpeg()
      .toBuffer();
    expect((await sharp(tagged).metadata()).orientation).toBe(6);
    expect((await sharp(tagged).metadata()).exif).toBeDefined();
    const made = (await makeImageVariants(tagged, 'image/jpeg'))!;
    expect([made.width, made.height]).toEqual([600, 1000]);
    expect(made.variants.map((v) => v.width)).toEqual([480]);
    const meta = await sharp(made.variants[0]!.body).metadata();
    expect([meta.width, meta.height]).toEqual([480, 800]);
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
  });

  it('対象外の形式・小さい画像・動く画像は版を作らない', async () => {
    expect(await makeImageVariants(await photo(800, 600), 'image/gif')).toBeNull();
    expect(await makeImageVariants(Buffer.from('<svg/>'), 'image/svg+xml')).toBeNull();
    expect((await makeImageVariants(await photo(400, 300), 'image/jpeg'))!.variants).toEqual([]);
    const frame = (background: string) =>
      sharp({ create: { width: 600, height: 400, channels: 3, background } })
        .png()
        .toBuffer();
    const animated = await sharp([await frame('#c33'), await frame('#3c3')], {
      join: { animated: true },
    })
      .webp()
      .toBuffer();
    expect((await sharp(animated).metadata()).pages).toBe(2);
    expect(await makeImageVariants(animated, 'image/webp')).toBeNull();
    await expect(makeImageVariants(Buffer.from('not an image'), 'image/jpeg')).rejects.toThrow();
  });

  it('一度作った版は一覧から読み、次の公開では元の画像を読まない', async () => {
    const { storage, map, calls } = memoryStorage();
    const body = await photo(1000, 750);
    let originals = 0;
    const input = {
      storage,
      orgId: 'org1',
      sha256: 'a'.repeat(64),
      ext: 'jpg',
      contentType: 'image/jpeg',
      size: body.length,
      original: async () => {
        originals += 1;
        return body;
      },
    };
    const first = (await ensureImageVariants(input))!;
    expect(first.files.map((f) => f.name)).toEqual([
      `${'a'.repeat(64)}-w480.jpg`,
      `${'a'.repeat(64)}-w800.jpg`,
    ]);
    expect(map.has(`public/org1/${'a'.repeat(64)}-w480.jpg`)).toBe(true);
    expect(map.has(`public/org1/${'a'.repeat(64)}.variants.json`)).toBe(true);
    const puts = calls.put;
    expect(await ensureImageVariants(input)).toEqual(first);
    expect(originals).toBe(1);
    expect(calls.put).toBe(puts);
    expect(srcSetFor(first, '/_m/a/x.jpg')).toBe(
      `/_m/a/${'a'.repeat(64)}-w480.jpg 480w, /_m/a/${'a'.repeat(64)}-w800.jpg 800w, /_m/a/x.jpg 1000w`,
    );
    expect(srcSetFor(null, '/_m/a/x.jpg')).toBeNull();
    expect(srcSetFor({ ...first, files: [] }, '/_m/a/x.jpg')).toBeNull();
  });

  it('元より容量が大きくなる版は使わない', async () => {
    const { storage } = memoryStorage();
    const body = await photo(900, 600);
    const index = (await ensureImageVariants({
      storage,
      orgId: 'org1',
      sha256: 'b'.repeat(64),
      ext: 'jpg',
      contentType: 'image/jpeg',
      // 元の容量を小さく申告する（すでに強く圧縮された写真）
      size: 1000,
      original: async () => body,
    }))!;
    expect(index.files).toEqual([]);
  });
});

describe('thumbnails for the workspace', () => {
  it('fit into 480 px, lie the right way round and carry no metadata', async () => {
    const body = await sharp(await photo(1200, 900))
      .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'someone' } } })
      .jpeg()
      .toBuffer();
    const small = (await makeThumbnail(body))!;
    const meta = await sharp(small).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 360, height: 480 });
    expect(meta.exif).toBeUndefined();
    expect(small.length).toBeLessThan(body.length);
  });

  it('never enlarge a small picture', async () => {
    const small = (await makeThumbnail(await photo(120, 80, 'png')))!;
    expect(await sharp(small).metadata()).toMatchObject({ width: 120, height: 80 });
  });

  it('are left out for animations and for files that are no pictures', async () => {
    // Two frames, one dark and one light
    const pixels = Buffer.concat([Buffer.alloc(40 * 40 * 3, 20), Buffer.alloc(40 * 40 * 3, 230)]);
    const two = await sharp(pixels, {
      raw: { width: 40, height: 80, channels: 3, pageHeight: 40 },
    })
      .webp()
      .toBuffer();
    expect((await sharp(two).metadata()).pages).toBe(2);
    expect(await makeThumbnail(two)).toBeNull();
    expect(await makeThumbnail(Buffer.from('not a picture'))).toBeNull();
  });
});
