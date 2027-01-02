import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { ObjectStorage } from '../storage';
import type { StoredObject } from '../storage/types';
import { animation, hasNotes, noise, withNotes } from '../../../test/pictures';
import {
  ensureImageVariants,
  makeCleanCopy,
  makeImageVariants,
  makeThumbnail,
  makeTexture,
  srcSetFor,
} from './images';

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

describe('the clean copy of a picture', () => {
  const size = async (body: Buffer) => {
    const { width, height } = await sharp(body).metadata();
    return [width, height];
  };

  it('is as good as the original, where that is as people need it', async () => {
    // A logo keeps its edges, and a photo that somebody has prepared is not saved once more
    const logo = noise(120, 40).ensureAlpha(0.5).png();
    const prepared = noise(900, 600).jpeg({ quality: 80, mozjpeg: true });
    const picture = noise(900, 600).webp({ lossless: true });
    for (const [type, make] of [
      ['image/png', logo],
      ['image/jpeg', prepared],
      ['image/webp', picture],
    ] as const) {
      const [plain, tagged] = [await make.toBuffer(), await withNotes(make).toBuffer()];
      const clean = (await makeCleanCopy(tagged, type))!;
      expect([type, await hasNotes(tagged), await hasNotes(clean)]).toEqual([type, true, false]);
      const pixels = (body: Buffer) => sharp(body).raw().toBuffer();
      expect((await pixels(clean)).equals(await pixels(plain))).toBe(true);
      expect(clean.length).toBeLessThan(tagged.length);
      // One that has nothing to hide is the same file
      expect((await makeCleanCopy(plain, type))!.equals(plain)).toBe(true);
    }
  });

  it('lies the right way round, and is no wider than a large screen', async () => {
    const upright = await withNotes(noise(900, 600).jpeg(), 6).toBuffer();
    expect(await size((await makeCleanCopy(upright, 'image/jpeg'))!)).toEqual([600, 900]);
    for (const [type, make] of [
      ['image/jpeg', noise(3600, 90).jpeg()],
      ['image/png', noise(3600, 90).png()],
      ['image/webp', noise(3600, 90).webp()],
    ] as const) {
      const clean = (await makeCleanCopy(await withNotes(make).toBuffer(), type))!;
      expect([type, ...(await size(clean))]).toEqual([type, 3200, 80]);
      expect(await hasNotes(clean)).toBe(false);
      expect(`image/${(await sharp(clean).metadata()).format}`).toBe(type);
    }
  });

  it('stays small: a photo straight from a camera, and a wide drawing with few colors', async () => {
    const camera = await noise(1200, 900).blur(3).jpeg({ quality: 100 }).toBuffer();
    const photo = (await makeCleanCopy(camera, 'image/jpeg'))!;
    expect(await size(photo)).toEqual([1200, 900]);
    expect(photo.length).toBeLessThan(camera.length / 2);

    const stripes = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="800">${Array.from(
        { length: 40 },
        (_, i) => `<path d="M${i * 97} 0l${i * 9} 800" stroke="#c33" stroke-width="7"/>`,
      ).join('')}</svg>`,
    );
    const drawing = await sharp(stripes).png({ palette: true }).toBuffer();
    const clean = (await makeCleanCopy(drawing, 'image/png'))!;
    expect(await size(clean)).toEqual([3200, 640]);
    // Its edges have more shades now
    expect(clean.length).toBeLessThan(drawing.length * 1.5);
  });

  it('keeps the colors of phones and cameras, and makes those of printers visible', async () => {
    const phone = noise(90, 60).jpeg().withMetadata({ orientation: 6, icc: 'p3' });
    const body = await phone.toBuffer();
    const clean = await sharp((await makeCleanCopy(body, 'image/jpeg'))!).metadata();
    expect(clean).toMatchObject({ width: 60, height: 90, space: 'srgb' });
    expect(clean.icc).toEqual((await sharp(body).metadata()).icc);

    const print = await noise(90, 60).toColourspace('cmyk').jpeg().toBuffer();
    const shown = await sharp((await makeCleanCopy(print, 'image/jpeg'))!).metadata();
    expect(shown).toMatchObject({ width: 90, height: 60, space: 'srgb' });
  });

  it('is made of a damaged photo too, but not of a file without a picture', async () => {
    const tagged = await withNotes(noise(900, 600).jpeg(), 6).toBuffer();
    const half = tagged.subarray(0, tagged.length / 2);
    const clean = (await makeCleanCopy(half, 'image/jpeg'))!;
    expect(clean.includes('SECRET')).toBe(false);
    expect(await sharp(clean).metadata()).toMatchObject({
      width: 900,
      height: 600,
      orientation: 6,
    });
    // Nothing in it can be seen, but it could still be read
    expect(await makeCleanCopy(tagged.subarray(0, 400), 'image/jpeg')).toBeNull();
  });

  it('is published instead of the original, and made again if it is gone', async () => {
    const { storage, map } = memoryStorage();
    const body = await withNotes(noise(1000, 700).jpeg()).toBuffer();
    const sha256 = 'c'.repeat(64);
    let originals = 0;
    const input = {
      storage,
      orgId: 'org1',
      sha256,
      ext: 'jpg',
      contentType: 'image/jpeg',
      size: body.length,
      original: async () => ((originals += 1), body),
    };
    // The list of an earlier version, which had published the original
    const old = { v: 1, width: 1000, height: 700, files: [] };
    await storage.put(
      `public/org1/${sha256}.variants.json`,
      Buffer.from(JSON.stringify(old)),
      'application/json',
    );
    const { full, width } = (await ensureImageVariants(input))!;
    expect([originals, width]).toEqual([1, 1000]);
    expect(full.name).toBe(`${full.sha256}.jpg`);
    const file = map.get(`public/org1/${full.name}`)!.body;
    expect([file.length, await hasNotes(file)]).toEqual([full.size, false]);
    expect(map.has(`public/org1/${sha256}.jpg`)).toBe(false);

    map.delete(`public/org1/${full.name}`);
    expect((await ensureImageVariants(input))!.full).toEqual(full);
    expect(originals).toBe(2);
    expect(map.has(`public/org1/${full.name}`)).toBe(true);
  });

  it('is taken from the one of a shared link, if there is one', async () => {
    const { storage, map } = memoryStorage();
    const body = await withNotes(noise(300, 200).jpeg()).toBuffer();
    const kept = (await makeCleanCopy(body, 'image/jpeg'))!;
    const { full } = (await ensureImageVariants({
      storage,
      orgId: 'org1',
      sha256: 'd'.repeat(64),
      ext: 'jpg',
      contentType: 'image/jpeg',
      size: body.length,
      original: async () => body,
      clean: async () => kept,
    }))!;
    expect(map.get(`public/org1/${full.name}`)!.body.equals(kept)).toBe(true);
  });
});

describe('a picture on an object of the 3D', () => {
  const textureOf = async (body: Buffer, contentType: string) => {
    const { storage, map } = memoryStorage();
    const index = (await ensureImageVariants({
      storage,
      orgId: 'org1',
      sha256: 'e'.repeat(64),
      ext: 'bin',
      contentType,
      size: body.length,
      original: async () => body,
    }))!;
    const file = index.texture && map.get(`public/org1/${index.texture.name}`)!.body;
    const listed = index.files.map((f) => f.width);
    return { listed, width: file && (await sharp(file).metadata()).width };
  };

  it('is no wider than a screen shows it there', async () => {
    const photo = await noise(2400, 60).jpeg().toBuffer();
    expect(await textureOf(photo, 'image/jpeg')).toEqual({
      listed: [480, 800, 1200, 1600],
      width: 1600,
    });
    // One color: the larger versions are larger files than the picture. Its pixels still count
    const flat = await sharp({
      create: { width: 2400, height: 1200, channels: 3, background: '#c33' },
    })
      .png({ palette: true })
      .toBuffer();
    expect(await textureOf(flat, 'image/png')).toEqual({ listed: [480, 800], width: 1600 });
  });

  it('is the one that the text shows, if that is small enough or an animation', async () => {
    const small = await noise(1600, 60).jpeg().toBuffer();
    expect(await textureOf(small, 'image/jpeg')).toEqual({ listed: [480, 800, 1200] });
    const moving = await (await animation('gif')).toBuffer();
    expect(await textureOf(moving, 'image/gif')).toEqual({ listed: [] });
  });

  it('is as clean for shared links', async () => {
    const tagged = await withNotes(noise(2400, 60).jpeg()).toBuffer();
    const body = (await makeTexture(tagged, 'image/jpeg'))!;
    expect(await sharp(body).metadata()).toMatchObject({ width: 1600, height: 40 });
    expect(await hasNotes(body)).toBe(false);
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
