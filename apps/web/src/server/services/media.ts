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

/** SVG はスクリプトを含められるため、危険な要素・属性を含むものを拒否する（配信時も sandbox で隔離する）。 */
export function isUnsafeSvg(text: string): boolean {
  return /<script|<foreignObject|\son[a-z]+\s*=|javascript:|<iframe|<embed|<object|xlink:href\s*=\s*["']\s*data:/i.test(
    text,
  );
}

export function detectMedia(buf: Buffer): DetectedMedia | null {
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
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
  if (ascii(buf, 0, 4) === 'GIF8')
    return {
      kind: 'image',
      contentType: 'image/gif',
      extension: 'gif',
      width: buf.readUInt16LE(6),
      height: buf.readUInt16LE(8),
    };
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
  const head = buf
    .subarray(0, 2048)
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) {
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
