import { promisify } from 'node:util';
import { deflate } from 'node:zlib';

/** What the server does with font files (TrueType) by itself. Everything else is left to HarfBuzz. */

export interface Table {
  tag: string;
  data: Buffer;
}

export function readTables(font: Buffer): Table[] {
  return Array.from({ length: font.readUInt16BE(4) }, (_, i) => {
    const record = 12 + i * 16;
    const from = font.readUInt32BE(record + 8);
    return {
      tag: font.toString('latin1', record, record + 4),
      data: Buffer.from(font.subarray(from, from + font.readUInt32BE(record + 12))),
    };
  });
}

/** A font file with these tables, in this order. The first bytes come from the font they are from. */
export function fontOf(font: Buffer, tables: Table[]): Buffer {
  const head = tables.find((t) => t.tag === 'head')!;
  head.data.writeUInt32BE(0, 8);
  const start = 12 + tables.length * 16;
  const directory = Buffer.alloc(start);
  font.copy(directory, 0, 0, 12);
  let at = start;
  const parts: Buffer[] = [directory];
  tables.forEach(({ tag, data }, i) => {
    const record = 12 + i * 16;
    directory.write(tag, record, 'latin1');
    directory.writeUInt32BE(checksum(data), record + 4);
    directory.writeUInt32BE(at, record + 8);
    directory.writeUInt32BE(data.length, record + 12);
    const padded = pad(data);
    parts.push(padded);
    at += padded.length;
  });
  const file = Buffer.concat(parts);
  const offset = file.indexOf(pad(head.data), start);
  file.writeUInt32BE((0xb1b0afba - checksum(file)) >>> 0, offset + 8);
  return file;
}

const pad = (data: Buffer) => Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);

function checksum(data: Buffer): number {
  const all = pad(data);
  let sum = 0;
  for (let i = 0; i < all.length; i += 4) sum = (sum + all.readUInt32BE(i)) >>> 0;
  return sum;
}

/** One table of a font, without a copy. */
function findTable(font: Buffer, tag: string): Buffer | undefined {
  for (let at = 12; at < 12 + font.readUInt16BE(4) * 16; at += 16)
    if (font.toString('latin1', at, at + 4) === tag) {
      const from = font.readUInt32BE(at + 8);
      return font.subarray(from, from + font.readUInt32BE(at + 12));
    }
  return undefined;
}
export function tableOf(font: Buffer, tag: string): Buffer {
  const table = findTable(font, tag);
  if (!table) throw new Error(`The font has no table ${tag}`);
  return table;
}

/** The features of a font that exchange its glyphs (GSUB), or those that move them (GPOS). */
export function featuresOf(font: Buffer, kind: 'GSUB' | 'GPOS'): Set<string> {
  const table = findTable(font, kind);
  const list = table?.readUInt16BE(6);
  const features = new Set<string>();
  if (!table || !list) return features;
  for (let i = 0; i < table.readUInt16BE(list); i++)
    features.add(table.toString('latin1', list + 2 + i * 6, list + 6 + i * 6));
  return features;
}

/** The glyph of every character a font has. */
export function glyphsOf(font: Buffer): Map<number, number> {
  const table = tableOf(font, 'cmap');
  const maps = Array.from({ length: table.readUInt16BE(2) }, (_, i) => {
    const at = table.readUInt32BE(8 + i * 8);
    return { at, format: table.readUInt16BE(at) };
  });
  const glyphs = new Map<number, number>();
  const all = maps.find((m) => m.format === 12);
  if (all) {
    const groups = table.readUInt32BE(all.at + 12);
    for (let i = 0; i < groups; i++) {
      const at = all.at + 16 + i * 12;
      const [from, to] = [table.readUInt32BE(at), table.readUInt32BE(at + 4)];
      const first = table.readUInt32BE(at + 8);
      for (let c = from; c <= to; c++) glyphs.set(c, first + c - from);
    }
    return glyphs;
  }
  const basic = maps.find((m) => m.format === 4);
  if (!basic) throw new Error('The font lists its characters in an unknown way');
  const segments = table.readUInt16BE(basic.at + 6) / 2;
  const ends = basic.at + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const offsets = deltas + segments * 2;
  for (let i = 0; i < segments; i++) {
    const [from, to] = [table.readUInt16BE(starts + i * 2), table.readUInt16BE(ends + i * 2)];
    const delta = table.readUInt16BE(deltas + i * 2);
    const offset = table.readUInt16BE(offsets + i * 2);
    for (let c = from; c <= to && c !== 0xffff; c++) {
      const own = offset ? table.readUInt16BE(offsets + i * 2 + offset + (c - from) * 2) : c;
      const glyph = own ? (own + delta) & 0xffff : 0;
      if (glyph) glyphs.set(c, glyph);
    }
  }
  return glyphs;
}

/** Gives characters another width, in em. Their drawings stay where they are. */
export function withWidths(font: Buffer, widths: Record<string, number>): Buffer {
  const tables = readTables(font);
  const table = (tag: string) => tables.find((t) => t.tag === tag)!;
  const [head, maxp, hhea, hmtx] = ['head', 'maxp', 'hhea', 'hmtx'].map(table) as Table[];
  const count = maxp!.data.readUInt16BE(4);
  // The glyphs at the end share one width. Here every glyph gets its own
  const own = hhea!.data.readUInt16BE(34);
  const all = Buffer.alloc(count * 4);
  hmtx!.data.copy(all, 0, 0, own * 4);
  for (let glyph = own; glyph < count; glyph++) {
    all.writeUInt16BE(hmtx!.data.readUInt16BE((own - 1) * 4), glyph * 4);
    all.writeInt16BE(hmtx!.data.readInt16BE(own * 4 + (glyph - own) * 2), glyph * 4 + 2);
  }
  const glyphs = glyphsOf(font);
  for (const [letter, width] of Object.entries(widths)) {
    const glyph = glyphs.get(letter.codePointAt(0)!);
    if (glyph) all.writeUInt16BE(Math.round(width * head!.data.readUInt16BE(18)), glyph * 4);
  }
  hmtx!.data = all;
  hhea!.data.writeUInt16BE(count, 34);
  return fontOf(font, tables);
}

/** Average width of the letters of a text, in em. */
export function averageWidth(font: Buffer, text: string, glyphs = glyphsOf(font)): number {
  const [head, hhea, hmtx] = ['head', 'hhea', 'hmtx'].map((tag) => tableOf(font, tag)) as [
    Buffer,
    Buffer,
    Buffer,
  ];
  const last = hhea.readUInt16BE(34) - 1;
  const width = (letter: string) =>
    hmtx.readUInt16BE(Math.min(glyphs.get(letter.codePointAt(0)!) ?? 0, last) * 4);
  const letters = [...text];
  return letters.reduce((sum, l) => sum + width(l), 0) / letters.length / head.readUInt16BE(18);
}

const packed = promisify(deflate);

/**
 * A font as WOFF: the same tables, each compressed. That takes 2 ms for a piece of a typeface, where the
 * 20 % smaller WOFF2 takes 100 and more. Compressing the answer instead is not possible: Next.js does not
 * let a route say that it has done so.
 */
export async function woffOf(font: Buffer): Promise<Buffer> {
  const tables = await Promise.all(
    readTables(font).map(async ({ data }) => {
      const small = await packed(data);
      return { size: data.length, data: small.length < data.length ? small : data };
    }),
  );
  const head = Buffer.alloc(44 + tables.length * 20);
  const parts: Buffer[] = [head];
  let length = head.length;
  let plain = 12 + tables.length * 16;
  tables.forEach(({ size, data }, i) => {
    const [from, to] = [12 + i * 16, 44 + i * 20];
    font.copy(head, to, from, from + 4); // the tag
    head.writeUInt32BE(length, to + 4);
    head.writeUInt32BE(data.length, to + 8);
    head.writeUInt32BE(size, to + 12);
    font.copy(head, to + 16, from + 4, from + 8); // the checksum
    const padded = [data, Buffer.alloc(-data.length & 3)];
    parts.push(...padded);
    length += data.length + padded[1]!.length;
    plain += (size + 3) & ~3;
  });
  head.write('wOFF', 'latin1');
  font.copy(head, 4, 0, 4);
  head.writeUInt32BE(length, 8);
  head.writeUInt16BE(tables.length, 12);
  head.writeUInt32BE(plain, 16);
  return Buffer.concat(parts);
}
