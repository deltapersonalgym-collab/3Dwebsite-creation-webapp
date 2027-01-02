/**
 * Tells what a file is by its content. Neither its name nor the type somebody claims for it counts.
 * Used by the server for uploads, and by the browser for files that never leave it.
 */

export interface DetectedMedia {
  kind: 'image' | 'model' | 'video' | 'document' | 'font';
  contentType: string;
  extension: string;
  width?: number;
  height?: number;
}

const startsWith = (file: Uint8Array, bytes: number[], offset = 0) =>
  bytes.every((b, i) => file[offset + i] === b);
const ascii = (file: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...file.subarray(start, end));
const viewOf = (file: Uint8Array) => new DataView(file.buffer, file.byteOffset, file.byteLength);
/** As text, with a byte order mark if there is one. */
const utf8 = (file: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(file);

function jpegSize(file: Uint8Array): { width: number; height: number } | undefined {
  const view = viewOf(file);
  let i = 2;
  while (i + 9 < file.length) {
    if (file[i] !== 0xff) return undefined;
    const marker = file[i + 1]!;
    const len = view.getUint16(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
    }
    i += 2 + len;
  }
  return undefined;
}

function webpSize(file: Uint8Array): { width: number; height: number } | undefined {
  const view = viewOf(file);
  const chunk = ascii(file, 12, 16);
  const uint24 = (at: number) => view.getUint16(at, true) | (view.getUint8(at + 2) << 16);
  if (chunk === 'VP8X' && file.length >= 30)
    return { width: 1 + uint24(24), height: 1 + uint24(27) };
  if (chunk === 'VP8 ' && file.length >= 30)
    return {
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
    };
  if (chunk === 'VP8L' && file.length >= 25) {
    const bits = view.getUint32(21, true);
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
  /\battributeName\s*=\s*(?:["']\s*)?(?:on|(?:[\w.-]+:)?href)/i,
  /<!ENTITY|<\?xml-stylesheet/i,
  /xlink:href\s*=\s*["']\s*data:/i,
];
const UNSAFE_LINKS = [
  /(?:java|vb)script:/i,
  /\bhref\s*=\s*(?:["']\s*)?data:(?!image\/(?:png|jpe?g|gif|webp|avif)[;,])/i,
];
/** What a drawing takes from elsewhere: letters from a typeface, pictures, and parts of other files */
const NOT_ITS_OWN = [
  /<(?:[\w.-]+:)?(?:text|image|feImage)\b/i,
  /\bhref\s*=\s*(?:["']\s*)?(?![\s"'&#])/i,
  /\burl\(\s*(?:(?:["']|&quot;|&apos;)\s*)?(?![\s"'&#]|data:)/i,
  /@import\b/i,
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

/** An SVG can carry scripts. One with such parts is refused. It is served in a sandbox as well. */
export function isUnsafeSvg(text: string): boolean {
  if (NOT_XML.test(text) || UNSAFE_MARKUP.some((re) => re.test(text))) return true;
  const resolved = resolvedText(text);
  return UNSAFE_LINKS.some((re) => re.test(resolved));
}

/**
 * Whether an SVG consists of its own shapes only, and so looks the same wherever it is drawn. Our server has no
 * typefaces and fetches nothing: it would draw a box for each letter, and leave out the rest.
 */
export function isPlainSvg(text: string): boolean {
  // Where a link leads to does not change the picture
  const drawn = text.replace(/<(?:[\w.-]+:)?a\s[^<>]*>/gi, '<a>');
  return !NOT_ITS_OWN.some((re) => re.test(drawn));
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

export function detectMedia(file: Uint8Array): DetectedMedia | null {
  if (startsWith(file, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    // The size follows the name of the first chunk. A shorter file is cut off
    if (file.length < 24) return null;
    return {
      kind: 'image',
      contentType: 'image/png',
      extension: 'png',
      width: viewOf(file).getUint32(16),
      height: viewOf(file).getUint32(20),
    };
  }
  if (startsWith(file, [0xff, 0xd8, 0xff]))
    return { kind: 'image', contentType: 'image/jpeg', extension: 'jpg', ...jpegSize(file) };
  if (ascii(file, 0, 4) === 'GIF8') {
    if (file.length < 10) return null;
    return {
      kind: 'image',
      contentType: 'image/gif',
      extension: 'gif',
      width: viewOf(file).getUint16(6, true),
      height: viewOf(file).getUint16(8, true),
    };
  }
  if (ascii(file, 0, 4) === 'RIFF' && ascii(file, 8, 12) === 'WEBP')
    return { kind: 'image', contentType: 'image/webp', extension: 'webp', ...webpSize(file) };
  if (ascii(file, 4, 8) === 'ftyp') {
    const brand = ascii(file, 8, 12);
    if (brand === 'avif' || brand === 'avis')
      return { kind: 'image', contentType: 'image/avif', extension: 'avif' };
    if (['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V '].includes(brand))
      return { kind: 'video', contentType: 'video/mp4', extension: 'mp4' };
  }
  if (ascii(file, 0, 4) === 'glTF')
    return { kind: 'model', contentType: 'model/gltf-binary', extension: 'glb' };
  if (ascii(file, 0, 5) === '%PDF-')
    return { kind: 'document', contentType: 'application/pdf', extension: 'pdf' };
  if (ascii(file, 0, 4) === 'wOF2')
    return { kind: 'font', contentType: 'font/woff2', extension: 'woff2' };
  if (startsWithSvg(utf8(file.subarray(0, 2048)))) {
    if (isUnsafeSvg(utf8(file))) return null;
    return { kind: 'image', contentType: 'image/svg+xml', extension: 'svg' };
  }
  return null;
}
