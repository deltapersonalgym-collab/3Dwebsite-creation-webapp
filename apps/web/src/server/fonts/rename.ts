import { fontOf, readTables } from './sfnt';

/**
 * Gives a font file names of its own.
 *
 * A typeface that was cut down is a modified version under the SIL Open Font License, and must not carry a
 * name its authors reserved ("Mona", "Pretendard"). The copyright line, the licence and the names of
 * the axes stay.
 */

/** Family, unique ID, full name, PostScript name, and the variants of the family name. */
const NAMES = new Set([1, 3, 4, 6, 16, 18, 20, 21, 25]);

/** The licence as font files state it (names 13 and 14). */
export const OPEN_FONT_LICENCE = {
  text: 'This Font Software is licensed under the SIL Open Font License, Version 1.1. This license is available with a FAQ at: https://openfontlicense.org',
  url: 'https://openfontlicense.org',
};

/** `licence` is written into the file if it does not name the Open Font License by itself. */
export function renameFont(
  font: Buffer,
  family: string,
  licence?: { text: string; url: string },
): Buffer {
  const tables = readTables(font);
  const name = tables.find((t) => t.tag === 'name');
  if (!name || !tables.some((t) => t.tag === 'head'))
    throw new Error('Not a TrueType or OpenType file');
  name.data = names(name.data, family, licence);
  return fontOf(font, tables);
}

/** Every name in a font file, by its number. */
export function fontNames(font: Buffer): Map<number, string> {
  const name = readTables(font).find((t) => t.tag === 'name');
  return new Map(name ? records(name.data).map((r) => [r.id, r.text]) : []);
}

interface NameRecord {
  /** Platform, encoding and language, as they are in the file. */
  where: Buffer;
  id: number;
  text: string;
  mac: boolean;
}
function records(table: Buffer): NameRecord[] {
  const strings = table.readUInt16BE(4);
  return Array.from({ length: table.readUInt16BE(2) }, (_, i) => {
    const at = 6 + i * 12;
    const from = strings + table.readUInt16BE(at + 10);
    const raw = Buffer.from(table.subarray(from, from + table.readUInt16BE(at + 8)));
    const mac = table.readUInt16BE(at) === 1;
    return {
      where: Buffer.from(table.subarray(at, at + 6)),
      id: table.readUInt16BE(at + 6),
      text: mac ? raw.toString('latin1') : raw.swap16().toString('utf16le'),
      mac,
    };
  });
}

/** Windows, Unicode, American English: where browsers and systems look. */
const HERE = Buffer.from([0, 3, 0, 1, 4, 9]);

function names(table: Buffer, family: string, licence?: { text: string; url: string }): Buffer {
  let all = records(table).map((r) => {
    if (!NAMES.has(r.id)) return r;
    const bare = r.id === 6 || r.id === 20 || r.id === 25;
    return { ...r, text: bare ? family.replace(/[^\w-]/g, '') : family };
  });
  if (licence && !all.some((r) => r.id === 13 && /open font licen[cs]e/i.test(r.text))) {
    all = all.filter((r) => r.id !== 13 && r.id !== 14);
    all.push({ where: HERE, id: 13, text: licence.text, mac: false });
    all.push({ where: HERE, id: 14, text: licence.url, mac: false });
    all.sort((a, b) => a.where.compare(b.where) || a.id - b.id);
  }
  const header = Buffer.alloc(6 + all.length * 12);
  header.writeUInt16BE(all.length, 2);
  header.writeUInt16BE(header.length, 4);
  const texts: Buffer[] = [];
  let at = 0;
  all.forEach(({ where, id, text, mac }, i) => {
    const bytes = mac ? Buffer.from(text, 'latin1') : Buffer.from(text, 'utf16le').swap16();
    const record = 6 + i * 12;
    where.copy(header, record);
    header.writeUInt16BE(id, record + 6);
    header.writeUInt16BE(bytes.length, record + 8);
    header.writeUInt16BE(at, record + 10);
    texts.push(bytes);
    at += bytes.length;
  });
  return Buffer.concat([header, ...texts]);
}
