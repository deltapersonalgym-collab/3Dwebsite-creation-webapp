/**
 * Takes out of a picture file what is not needed to draw it: where and when it was taken, the device, names, programs.
 * What one sees stays as it is, bit for bit.
 *
 * Each format has a list of the parts that it needs, and the rest goes, so that a kind of note goes as well that nobody
 * here has heard of. The files come from customers: a damaged one keeps what can still be drawn, and is no error.
 */
import sharp, { type Metadata } from 'sharp';

const hex = (digits: string) => Buffer.from(digits.replaceAll(' ', ''), 'hex');
const named = (file: Buffer, at: number, length = 4) => file.toString('latin1', at, at + length);

/** The colors depend on these. From E0 on, all other segments are notes, or further pictures */
const JPEG_COLORS: Record<number, string> = {
  0xe0: 'JFIF\0',
  0xe2: 'ICC_PROFILE\0',
  0xee: 'Adobe',
};
/** It can hold a small picture of its own, which this one does without */
const PLAIN_JFIF = hex('ffe0 0010 4a46494600 0102 00 0001 0001 0000');

/** An FF that begins no segment: it is data, a filler, or one of the markers that stand alone */
const standsAlone = (next: number | undefined) =>
  next === undefined || next <= 0x01 || next === 0xff || (next >= 0xd0 && next <= 0xd8);

function nextSegment(file: Buffer, from: number): number {
  let at = file.indexOf(0xff, from);
  while (at >= 0 && standsAlone(file[at + 1])) at = file.indexOf(0xff, at + 1);
  return at < 0 ? file.length : at;
}

/** The one note that changes what one sees. Without it a photo would lie on its side */
const jpegOrientation = (value: number) =>
  hex(`ffe1 0022 457869660000 4d4d002a00000008 0001 0112000300000001000${value}0000 00000000`);

function jpeg(file: Buffer, orientation: number): Buffer | null {
  const kept = [file.subarray(0, 2)];
  if (orientation > 1) kept.push(jpegOrientation(orientation));
  let drawn = false;
  let at = nextSegment(file, 2);
  // Behind the end of the picture (D9) phones put a short film, or a second picture with notes of its own
  while (at + 4 <= file.length && file[at + 1] !== 0xd9) {
    const kind = file[at + 1]!;
    const end = at + 2 + Math.max(2, file.readUInt16BE(at + 2));
    const next = nextSegment(file, end);
    const color = JPEG_COLORS[kind];
    if (kind === 0xda) {
      // The data of the picture has no length. It goes on to the next segment
      kept.push(file.subarray(at, next));
      drawn = true;
    } else if (kind === 0xe0 && end - at > PLAIN_JFIF.length) {
      if (named(file, at + 4, 5) === color) kept.push(PLAIN_JFIF);
    } else if (kind < 0xe0 || (color && named(file, at + 4, color.length) === color)) {
      kept.push(file.subarray(at, end));
    }
    at = next;
  }
  return drawn ? Buffer.concat([...kept, hex('ffd9')]) : null;
}

/** The last three are the frames of an animation */
const PNG_PARTS = new Set(
  'IHDR PLTE IDAT IEND tRNS cHRM gAMA iCCP sBIT sRGB cICP mDCV cLLI bKGD pHYs acTL fcTL fdAT'.split(
    ' ',
  ),
);

function* pngParts(file: Buffer) {
  for (let at = 8; at + 12 <= file.length; ) {
    const end = at + 12 + file.readUInt32BE(at);
    const kind = named(file, at + 4);
    yield { kind, part: file.subarray(at, end) };
    // Programs that crop have left the rest of the larger picture behind the end
    if (kind === 'IEND') return;
    at = end;
  }
}

/** The image library sees only the first picture of such a file */
export function isAnimatedPng(file: Buffer): boolean {
  for (const { kind } of pngParts(file)) {
    if (kind === 'acTL') return true;
    if (kind === 'IDAT') return false;
  }
  return false;
}

function png(file: Buffer): Buffer | null {
  const parts = [...pngParts(file)].filter(({ kind }) => PNG_PARTS.has(kind));
  if (!parts.some(({ kind }) => kind === 'IDAT')) return null;
  return Buffer.concat([file.subarray(0, 8), ...parts.map(({ part }) => part)]);
}

const WEBP_PARTS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ICCP', 'ANIM', 'ANMF']);

function webp(file: Buffer): Buffer | null {
  const kept = [file.subarray(0, 12)];
  let drawn = false;
  for (let at = 12; at + 8 <= file.length; ) {
    const kind = named(file, at);
    const size = file.readUInt32LE(at + 4);
    const end = at + 8 + size + (size % 2);
    if (WEBP_PARTS.has(kind)) {
      const part = Buffer.from(file.subarray(at, end));
      // This part announces the notes that are gone now
      if (kind === 'VP8X') part[8]! &= ~0x0c;
      else drawn ||= kind.startsWith('VP8') || kind === 'ANMF';
      kept.push(part);
    }
    at = end;
  }
  if (!drawn) return null;
  const out = Buffer.concat(kept);
  out.writeUInt32LE(out.length - 8, 4);
  return out;
}

/** How often an animation repeats, and its colors */
const GIF_PROGRAMS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0', 'ICCRGBG1012']);

function gif(file: Buffer): Buffer | null {
  const colors = (flags = 0) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  /** Data comes in blocks, each with its length in front. An empty one is the last */
  const behindBlocks = (from: number) => {
    let at = from;
    while (file[at]) at += 1 + file[at]!;
    return at + 1;
  };
  let at = 13 + colors(file[10]);
  const kept = [file.subarray(0, at)];
  let drawn = false;
  while (at < file.length) {
    const from = at;
    if (file[at] === 0x2c) {
      at = behindBlocks(at + 11 + colors(file[at + 9]));
      kept.push(file.subarray(from, at));
      drawn = true;
    } else if (file[at] === 0x21) {
      at = behindBlocks(at + 2);
      const kind = file[from + 1];
      // How long a picture stays (F9). The others are comments, and what programs have written (FF)
      if (kind === 0xf9 || (kind === 0xff && GIF_PROGRAMS.has(named(file, from + 3, 11))))
        kept.push(file.subarray(from, at));
    } else if (file[at] === 0) at += 1;
    else break;
  }
  return drawn ? Buffer.concat([...kept, hex('3b')]) : null;
}

/** Less than this says nothing, and could be anywhere in the data of a picture by chance */
const SHORTEST_NOTE = 16;

/** Its notes lie among the data, at places that a table names. They are emptied there, so that nothing moves */
function avif(file: Buffer, { exif, xmp }: Metadata): Buffer {
  const out = Buffer.from(file);
  const empty = (note: Buffer, rest: string, head = Buffer.alloc(0)) => {
    if (note.length < SHORTEST_NOTE) return;
    for (let at = out.indexOf(note); at >= 0; at = out.indexOf(note, at + note.length)) {
      out.fill(rest, at, at + note.length);
      head.copy(out, at);
    }
  };
  // Decoders want to find the beginning of a list. This one has no entries
  if (exif) empty(exif.subarray(named(exif, 0) === 'Exif' ? 6 : 0), '\0', hex('4d4d002a00000008'));
  if (xmp) empty(xmp, ' ');
  return out;
}

/** Reads the beginning of the file only, whatever the size of the picture */
const notesOf = async (file: Buffer) => sharp(file, { limitInputPixels: false }).metadata();

/** Null for a file from which nothing can be drawn, and for formats that this does not know (SVG) */
export async function withoutMetadata(file: Buffer, contentType: string): Promise<Buffer | null> {
  if (contentType === 'image/png') return png(file);
  if (contentType === 'image/webp') return webp(file);
  if (contentType === 'image/gif') return gif(file);
  if (contentType !== 'image/jpeg' && contentType !== 'image/avif') return null;
  const notes = await notesOf(file).catch(() => null);
  if (contentType === 'image/jpeg') return jpeg(file, notes?.orientation ?? 1);
  // The library does not know moving ones, but browsers do. They stay as they are
  return notes ? avif(file, notes) : file;
}
