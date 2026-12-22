/** What the server reads from font files (TrueType) by itself. Everything else is left to HarfBuzz. */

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

/** One table of a font, without a copy. */
function tableOf(font: Buffer, tag: string): Buffer {
  for (let at = 12; at < 12 + font.readUInt16BE(4) * 16; at += 16)
    if (font.toString('latin1', at, at + 4) === tag) {
      const from = font.readUInt32BE(at + 8);
      return font.subarray(from, from + font.readUInt32BE(at + 12));
    }
  throw new Error(`The font has no table ${tag}`);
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

/** Letters in about the proportion in which running text has them, with the spaces between words. */
const TEXT = 'aaabcdeeeefghiijklmnnoopqrrssttuvwxyz      ';

/** Average width of a letter in running Latin text, in em. */
export function latinWidth(font: Buffer, glyphs = glyphsOf(font)): number {
  const [head, hhea, hmtx] = ['head', 'hhea', 'hmtx'].map((tag) => tableOf(font, tag)) as [
    Buffer,
    Buffer,
    Buffer,
  ];
  const last = hhea.readUInt16BE(34) - 1;
  const width = (letter: string) =>
    hmtx.readUInt16BE(Math.min(glyphs.get(letter.codePointAt(0)!) ?? 0, last) * 4);
  const sum = [...TEXT].reduce((s, letter) => s + width(letter), 0);
  return sum / TEXT.length / head.readUInt16BE(18);
}
