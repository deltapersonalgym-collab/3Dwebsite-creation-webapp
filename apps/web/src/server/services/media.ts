/** アップロードされたファイルの種類を内容（先頭バイト）から判定する。拡張子・申告値は信用しない。 */

export interface DetectedMedia {
  kind: 'image' | 'model' | 'video' | 'document' | 'font';
  contentType: string;
  extension: string;
  width?: number;
  height?: number;
}

const startsWith = (buf: Buffer, bytes: number[], offset = 0) =>
  bytes.every((b, i) => buf[offset + i] === b);
const ascii = (buf: Buffer, start: number, end: number) =>
  buf.subarray(start, end).toString('latin1');

function jpegSize(buf: Buffer): { width: number; height: number } | undefined {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return undefined;
    const marker = buf[i + 1]!;
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return undefined;
}

function webpSize(buf: Buffer): { width: number; height: number } | undefined {
  const chunk = ascii(buf, 12, 16);
  if (chunk === 'VP8X' && buf.length >= 30)
    return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
  if (chunk === 'VP8 ' && buf.length >= 30)
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return undefined;
}

/**
 * Characters that XML does not allow. A file that contains them is not UTF-8 text: a declared encoding such as
 * ISO-2022-JP would turn "<scr<ESC>(Bipt>" into a script element that the checks below cannot see.
 */
// eslint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;

/** Elements (with or without a namespace prefix), event attributes and instructions that can run or load code */
const UNSAFE_MARKUP = [
  /<(?:[\w.-]+:)?(?:script|foreignObject|iframe|embed|object|handler|listener)\b/i,
  /[\s"'/](?:[\w.-]+:)?on[a-z]+\s*=/i,
  // <set> and <animate> can add an event attribute or change a link afterwards
  /\battributeName\s*=\s*["']?\s*(?:on|(?:[\w.-]+:)?href)/i,
  /<!ENTITY|<\?xml-stylesheet/i,
  /xlink:href\s*=\s*["']\s*data:/i,
];
const UNSAFE_LINKS = [
  /(?:java|vb)script:/i,
  /\bhref\s*=\s*["']?\s*data:(?!image\/(?:png|jpe?g|gif|webp|avif)[;,])/i,
];

/** Attribute values as a browser reads them: character references resolved, tabs and line breaks of a URL removed */
function resolvedText(text: string): string {
  return text
    .replace(/&#(?:x([0-9a-f]{1,6})|([0-9]{1,7}));/gi, (m, hex?: string, dec?: string) => {
      const code = hex ? parseInt(hex, 16) : Number(dec);
      return code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/[\t\n\r]/g, '');
}

/** SVG はスクリプトを含められるため、危険な要素・属性を含むものを拒否する（配信時も sandbox で隔離する）。 */
export function isUnsafeSvg(text: string): boolean {
  if (NOT_XML.test(text) || UNSAFE_MARKUP.some((re) => re.test(text))) return true;
  const resolved = resolvedText(text);
  return UNSAFE_LINKS.some((re) => re.test(resolved));
}

/**
 * Whether the root element is <svg>, after an XML declaration, comments and a DOCTYPE. Read step by step: a single
 * pattern with nested repetitions took exponential time for a few hundred bytes such as "<!----><!---->…".
 */
function startsWithSvg(head: string): boolean {
  let rest = head.replace(/^\uFEFF/, '').trimStart();
  const skip = (open: string, close: string) => {
    if (rest.slice(0, open.length).toLowerCase() !== open) return false;
    const end = rest.indexOf(close, open.length);
    rest = end < 0 ? '' : rest.slice(end + close.length).trimStart();
    return true;
  };
  skip('<?xml', '>');
  while (skip('<!--', '-->'));
  skip('<!doctype svg', '>');
  return /^<svg[\s>]/i.test(rest);
}

export function detectMedia(buf: Buffer): DetectedMedia | null {
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    // The size follows the name of the first chunk. A shorter file is cut off
    if (buf.length < 24) return null;
    return {
      kind: 'image',
      contentType: 'image/png',
      extension: 'png',
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }
  if (startsWith(buf, [0xff, 0xd8, 0xff]))
    return { kind: 'image', contentType: 'image/jpeg', extension: 'jpg', ...jpegSize(buf) };
  if (ascii(buf, 0, 4) === 'GIF8') {
    if (buf.length < 10) return null;
    return {
      kind: 'image',
      contentType: 'image/gif',
      extension: 'gif',
      width: buf.readUInt16LE(6),
      height: buf.readUInt16LE(8),
    };
  }
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP')
    return { kind: 'image', contentType: 'image/webp', extension: 'webp', ...webpSize(buf) };
  if (ascii(buf, 4, 8) === 'ftyp') {
    const brand = ascii(buf, 8, 12);
    if (brand === 'avif' || brand === 'avis')
      return { kind: 'image', contentType: 'image/avif', extension: 'avif' };
    if (['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V '].includes(brand))
      return { kind: 'video', contentType: 'video/mp4', extension: 'mp4' };
  }
  if (ascii(buf, 0, 4) === 'glTF')
    return { kind: 'model', contentType: 'model/gltf-binary', extension: 'glb' };
  if (ascii(buf, 0, 5) === '%PDF-')
    return { kind: 'document', contentType: 'application/pdf', extension: 'pdf' };
  if (ascii(buf, 0, 4) === 'wOF2')
    return { kind: 'font', contentType: 'font/woff2', extension: 'woff2' };
  if (startsWithSvg(buf.subarray(0, 2048).toString('utf8'))) {
    if (isUnsafeSvg(buf.toString('utf8'))) return null;
    return { kind: 'image', contentType: 'image/svg+xml', extension: 'svg' };
  }
  return null;
}

/** ストレージキーに使えるファイル名へ変換する（元の名前はDBに保存）。 */
export function safeFilename(name: string, extension: string): string {
  const base = name
    .replace(/\.[^.]*$/, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return `${base || 'file'}.${extension}`;
}
