import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { animation, hasNotes, noise, SECRET, withNotes } from '../../../test/pictures';
import { isAnimatedPng, withoutMetadata } from './metadata';

const pixels = async (file: Buffer) =>
  sharp(file, { pages: -1, ignoreIcc: true }).raw().toBuffer({ resolveWithObject: true });
/** The file has lost its notes, and one sees the same as before */
async function expectClean(before: Buffer, type: string) {
  expect(await hasNotes(before)).toBe(true);
  const after = (await withoutMetadata(before, type))!;
  expect(await hasNotes(after)).toBe(false);
  const [a, b] = [await pixels(before), await pixels(after)];
  expect(b.info).toEqual(a.info);
  expect(b.data.equals(a.data)).toBe(true);
  return after;
}
const between = (file: Buffer, at: number, ...more: Buffer[]) =>
  Buffer.concat([file.subarray(0, at), ...more, file.subarray(at)]);

/** A segment of a JPEG */
const segment = (kind: number, text: string | Buffer) => {
  const body = Buffer.from(text);
  const head = Buffer.from([0xff, kind, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
const chunk = (kind: string, body: Buffer) => {
  const named = Buffer.concat([Buffer.from(kind, 'latin1'), body]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(body.length);
  sum.writeUInt32BE(crc32(named));
  return Buffer.concat([length, named, sum]);
};

describe('a JPEG', () => {
  it('keeps its picture and its colors only', async () => {
    const plain = await withNotes(noise(90, 60).jpeg({ quality: 90 })).toBuffer();
    // What programs write besides, and what phones put behind the picture
    const thumbnail = Buffer.concat([Buffer.from('JFIF\0\x01\x02\0\0\x01\0\x01\x02\x01'), Buffer.from(SECRET)]); // prettier-ignore
    const full = Buffer.concat([
      between(
        plain,
        2,
        segment(0xe0, thumbnail),
        segment(0xe2, `MPF\0${SECRET}`),
        segment(0xed, `Photoshop 3.0\0${SECRET}`),
        segment(0xfe, SECRET),
      ),
      plain,
      Buffer.from(SECRET),
    ]);
    const after = await expectClean(full, 'image/jpeg');
    expect((await sharp(after).metadata()).icc).toEqual((await sharp(plain).metadata()).icc);
    expect(after.length).toBeLessThan(plain.length);
    // One without notes stays the same file, and with it its address
    expect((await withoutMetadata(after, 'image/jpeg'))!.equals(after)).toBe(true);
  });

  it('can be in several scans, and in the colors of a printer', async () => {
    const scans = noise(90, 60).jpeg({ progressive: true });
    await expectClean(await withNotes(scans).toBuffer(), 'image/jpeg');
    const print = noise(90, 60).toColourspace('cmyk').jpeg();
    const file = await print.withExif({ IFD0: { Make: SECRET } }).toBuffer();
    expect((await sharp(file).metadata()).space).toBe('cmyk');
    await expectClean(file, 'image/jpeg');
  });

  it('still says which side is up, and nothing else', async () => {
    const file = await withNotes(noise(90, 60).jpeg(), 6).toBuffer();
    const after = (await withoutMetadata(file, 'image/jpeg'))!;
    const { orientation, exif, xmp } = await sharp(after).metadata();
    expect(orientation).toBe(6);
    expect(xmp).toBeUndefined();
    // The beginning of a list, and one entry
    expect(exif).toHaveLength(6 + 8 + 2 + 12 + 4);
    expect(after.includes(SECRET)).toBe(false);
    expect((await pixels(after)).data.equals((await pixels(file)).data)).toBe(true);
  });
});

describe('a PNG', () => {
  it('keeps its picture, and loses what a crop has left behind', async () => {
    const alpha = noise(90, 60).ensureAlpha(0.5).png();
    const plain = await withNotes(alpha).toBuffer();
    const text = chunk('tEXt', Buffer.from(`Comment\0${SECRET}`));
    const full = Buffer.concat([between(plain, 33, text), Buffer.from(SECRET)]);
    const after = await expectClean(full, 'image/png');
    expect(await sharp(after).metadata()).toMatchObject({ hasAlpha: true, hasProfile: true });
  });

  it('can be an animation', async () => {
    const still = await sharp({ create: { width: 2, height: 1, channels: 3, background: '#f00' } })
      .png()
      .toBuffer();
    const at = still.indexOf('IDAT') - 4;
    const size = still.readUInt32BE(at);
    const data = still.subarray(at + 8, at + 8 + size);
    const number = (n: number) => Buffer.from([0, 0, 0, n]);
    const frame = (n: number) =>
      chunk('fcTL', Buffer.concat([number(n), number(2), number(1), Buffer.alloc(14)]));
    const moving = Buffer.concat([
      still.subarray(0, at),
      chunk('acTL', Buffer.concat([number(2), number(0)])),
      chunk('tEXt', Buffer.from(SECRET)),
      frame(0),
      still.subarray(at, at + 12 + size),
      frame(1),
      chunk('fdAT', Buffer.concat([number(2), data])),
      still.subarray(at + 12 + size),
    ]);
    expect(isAnimatedPng(still)).toBe(false);
    expect(isAnimatedPng(moving)).toBe(true);
    const after = (await withoutMetadata(moving, 'image/png'))!;
    expect(after.includes(SECRET)).toBe(false);
    expect(after.length).toBe(moving.length - 12 - SECRET.length);
    for (const kind of ['acTL', 'fcTL', 'fdAT']) expect(after.includes(kind)).toBe(true);
  });
});

describe('a WebP', () => {
  it('keeps its picture, also a transparent or a moving one', async () => {
    for (const make of [
      noise(90, 60).webp(),
      noise(90, 60).ensureAlpha(0.5).webp({ lossless: true }),
      await animation('webp'),
    ])
      await expectClean(await withNotes(make).toBuffer(), 'image/webp');
  });
});

describe('a GIF', () => {
  it('keeps its frames, and how often they repeat', async () => {
    const plain = await (await animation('gif')).gif({ loop: 0 }).toBuffer();
    const colors = 13 + (plain[10]! & 0x80 ? 3 * 2 ** ((plain[10]! & 7) + 1) : 0);
    const block = (text: string) => Buffer.from([text.length, ...Buffer.from(text, 'latin1')]);
    const comment = Buffer.concat([Buffer.from([0x21, 0xfe]), block(SECRET), Buffer.from([0])]);
    const xmp = Buffer.concat([
      Buffer.from([0x21, 0xff]),
      block('XMP DataXMP'),
      block(SECRET),
      Buffer.from([0]),
    ]);
    const full = Buffer.concat([between(plain, colors, comment, xmp), Buffer.from(SECRET)]);
    const after = await expectClean(full, 'image/gif');
    expect(after.equals(plain)).toBe(true);
    expect(after.includes('NETSCAPE2.0')).toBe(true);
  });
});

describe('an AVIF', () => {
  it('stays as it is if the library cannot read it, because a browser may', async () => {
    const file = Buffer.from('\0\0\0\x18ftypavis\0\0\0\0avismsf1');
    expect(await withoutMetadata(file, 'image/avif')).toBe(file);
  });

  it('has its notes emptied where they are', async () => {
    const full = await withNotes(noise(64, 64).avif({ effort: 0 })).toBuffer();
    const after = await expectClean(full, 'image/avif');
    expect(after.length).toBe(full.length);
  });
});

describe('a file that is no picture', () => {
  it('is no error, wherever it ends', async () => {
    const files: [string, Buffer][] = [
      ['image/jpeg', await withNotes(noise(40, 30).jpeg({ progressive: true })).toBuffer()],
      ['image/png', await withNotes(noise(40, 30).png()).toBuffer()],
      ['image/webp', await withNotes(await animation('webp')).toBuffer()],
      ['image/gif', await (await animation('gif')).toBuffer()],
    ];
    for (const [type, file] of files) {
      const step = Math.max(1, Math.floor(file.length / 200));
      for (let end = 0; end < file.length; end += step) {
        const after = await withoutMetadata(file.subarray(0, end), type);
        expect(after?.includes(SECRET) ?? false).toBe(false);
      }
      // Lengths that lead out of the file, or nowhere
      for (const wrong of [0x00, 0xff]) {
        const broken = Buffer.from(file);
        broken.fill(wrong, 20, 60);
        await withoutMetadata(broken, type);
      }
      expect(await withoutMetadata(Buffer.from('not a picture'), type)).toBeNull();
    }
    expect(await withoutMetadata(Buffer.from('<svg/>'), 'image/svg+xml')).toBeNull();
  });
});
