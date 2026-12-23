import { inflateSync } from 'node:zlib';

interface Rule {
  family: string;
  weights: [number, number];
  ranges: [number, number][];
  /** `size-adjust`, and what of a line is above and below the baseline after it, in em. */
  size: number;
  above: number;
  below: number;
}

const rulesOf = (css: string): (Rule & { src: string })[] =>
  [...css.matchAll(/@font-face\{(.*?)\}/g)].map(([, body]) => {
    const value = (name: string) => new RegExp(`(?:^|;)${name}:([^;]*)`).exec(body!)?.[1];
    const share = (name: string) => parseFloat(value(name) ?? '100') / 100;
    const size = share('size-adjust');
    return {
      family: value('font-family')!,
      src: value('src')!,
      weights: value('font-weight')!.split(' ').map(Number) as [number, number],
      ranges: value('unicode-range')!
        .split(',')
        .map((range) => {
          const [from, to] = range.slice(2).split('-');
          return [parseInt(from!, 16), parseInt(to ?? from!, 16)] as [number, number];
        }),
      size,
      above: share('ascent-override') * size,
      below: share('descent-override') * size,
    };
  });

/** The rules of a stylesheet that load a file. */
export const fontRules = (css: string): (Rule & { file: string })[] =>
  rulesOf(css).flatMap(({ src, ...rule }) => {
    const file = /url\((.*?)\)/.exec(src)?.[1];
    return file ? { ...rule, file } : [];
  });

/** The rules that take a typeface of the device, by its names. */
export const deviceRules = (css: string): (Rule & { names: string[] })[] =>
  rulesOf(css).flatMap(({ src, ...rule }) => {
    const names = [...src.matchAll(/local\('(.*?)'\)/g)].map(([, name]) => name!);
    return names.length ? { ...rule, names } : [];
  });

/**
 * Which file a browser takes for a letter. It asks the families in the order of `font-family`, takes the
 * last rule that covers the letter, and goes on to the next family if the file does not have it.
 */
export function fontReader(
  css: string,
  stack: string,
  weight: number,
  lettersOf: (file: string) => { has(code: number): boolean },
) {
  const rules = fontRules(css).filter(({ weights: [a, b] }) => weight >= a && weight <= b);
  const families = [...stack.matchAll(/'(vx-[^']*)'/g)].map(([, name]) => name!);
  return (letter: string | number): string | undefined => {
    const code = typeof letter === 'number' ? letter : letter.codePointAt(0)!;
    for (const family of families) {
      const rule = rules.findLast(
        (r) => r.family === family && r.ranges.some(([a, b]) => code >= a && code <= b),
      );
      if (rule && lettersOf(rule.file).has(code)) return rule.file;
    }
    return undefined;
  };
}

/** The font inside a WOFF file, as a browser unpacks it. */
export function trueTypeOf(woff: Buffer): Buffer {
  const count = woff.readUInt16BE(12);
  const font = Buffer.alloc(woff.readUInt32BE(16));
  woff.copy(font, 0, 4, 8);
  font.writeUInt16BE(count, 4);
  let at = 12 + count * 16;
  for (let i = 0; i < count; i++) {
    const [from, to] = [44 + i * 20, 12 + i * 16];
    const [offset, length, size] = [4, 8, 12].map((n) => woff.readUInt32BE(from + n)) as [
      number,
      number,
      number,
    ];
    const data = woff.subarray(offset, offset + length);
    woff.copy(font, to, from, from + 4);
    woff.copy(font, to + 4, from + 16, from + 20);
    font.writeUInt32BE(at, to + 8);
    font.writeUInt32BE(size, to + 12);
    (length < size ? inflateSync(data) : data).copy(font, at);
    at += (size + 3) & ~3;
  }
  return font;
}
