import { glyphsOf, tableOf } from './sfnt';

/** A letter as a filled shape. As in the font, its y axis points up. */
export interface Outline {
  /** Data of an SVG path. */
  path: string;
  left: number;
  bottom: number;
  right: number;
  top: number;
}

interface Point {
  x: number;
  y: number;
  /** On the curve. The others pull it towards them. */
  on: boolean;
}

/** Bits of a point in the table glyf. */
const POINT = { on: 1, shortX: 2, shortY: 4, repeat: 8, sameX: 16, sameY: 32 };
/** Bits of a glyph that is part of another one. */
const PART = { words: 1, shift: 2, scale: 8, more: 32, twoScales: 64, matrix: 128 };
/** Accents on letters are one level deep. A font that goes on for ever is broken. */
const DEEPEST = 6;

/** The shape of a character in a TrueType file. Nothing if the font does not have it, or if it is empty. */
export function outlineOf(font: Buffer, character: number): Outline | undefined {
  const glyph = glyphsOf(font).get(character);
  if (!glyph) return undefined;
  const loca = tableOf(font, 'loca');
  const long = tableOf(font, 'head').readInt16BE(50) === 1;
  const glyf = tableOf(font, 'glyf');
  const start = (i: number) => (long ? loca.readUInt32BE(i * 4) : loca.readUInt16BE(i * 2) * 2);
  const dataOf = (i: number) => glyf.subarray(start(i), start(i + 1));

  const data = dataOf(glyph);
  if (!data.length) return undefined;
  const [left, bottom, right, top] = [2, 4, 6, 8].map((at) => data.readInt16BE(at)) as [
    number,
    number,
    number,
    number,
  ];
  const path = contoursOf(glyph, dataOf).map(pathOf).join('');
  return path ? { path, left, bottom, right, top } : undefined;
}

function contoursOf(glyph: number, dataOf: (glyph: number) => Buffer, depth = 0): Point[][] {
  const data = dataOf(glyph);
  if (!data.length || depth > DEEPEST) return [];
  const count = data.readInt16BE(0);
  let at = 10;
  if (count < 0) {
    const all: Point[][] = [];
    let flags: number;
    do {
      flags = data.readUInt16BE(at);
      const part = data.readUInt16BE(at + 2);
      const words = flags & PART.words;
      let [dx, dy] = words
        ? [data.readInt16BE(at + 4), data.readInt16BE(at + 6)]
        : [data.readInt8(at + 4), data.readInt8(at + 5)];
      at += words ? 8 : 6;
      // Otherwise they are the numbers of two points that lie on each other. None of our typefaces does that
      if (!(flags & PART.shift)) [dx, dy] = [0, 0];
      const factor = () => data.readInt16BE((at += 2) - 2) / 2 ** 14;
      let [a, b, c, d] = [1, 0, 0, 1];
      if (flags & PART.scale) a = d = factor();
      else if (flags & PART.twoScales) [a, d] = [factor(), factor()];
      else if (flags & PART.matrix) [a, b, c, d] = [factor(), factor(), factor(), factor()];
      for (const contour of contoursOf(part, dataOf, depth + 1))
        all.push(
          contour.map(({ x, y, on }) => ({ x: a * x + c * y + dx, y: b * x + d * y + dy, on })),
        );
    } while (flags & PART.more);
    return all;
  }

  const ends = Array.from({ length: count }, (_, i) => data.readUInt16BE(at + i * 2));
  at += count * 2;
  // The hints for coarse screens
  at += 2 + data.readUInt16BE(at);
  const flags: number[] = [];
  while (flags.length <= (ends.at(-1) ?? -1)) {
    const flag = data[at++]!;
    const times = flag & POINT.repeat ? data[at++]! : 0;
    for (let i = 0; i <= times; i++) flags.push(flag);
  }
  // Every coordinate is the distance from the one before
  const along = (short: number, same: number) => {
    let v = 0;
    return flags.map((flag) => {
      if (flag & short) v += flag & same ? data[at++]! : -data[at++]!;
      else if (!(flag & same)) v += data.readInt16BE((at += 2) - 2);
      return v;
    });
  };
  const xs = along(POINT.shortX, POINT.sameX);
  const ys = along(POINT.shortY, POINT.sameY);
  const points = flags.map((flag, i) => ({ x: xs[i]!, y: ys[i]!, on: !!(flag & POINT.on) }));
  return ends.map((end, i) => points.slice(i ? ends[i - 1]! + 1 : 0, end + 1));
}

const between = (a: Point, b: Point): Point => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
  on: true,
});
const xy = ({ x, y }: Point) => `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;

/** A closed line. Between two points that are not on the curve lies one that is. */
function pathOf(points: Point[]): string {
  if (points.length < 2) return '';
  const first = points.findIndex((p) => p.on);
  const ring =
    first < 0
      ? [between(points.at(-1)!, points[0]!), ...points]
      : [...points.slice(first), ...points.slice(0, first)];
  let path = `M${xy(ring[0]!)}`;
  for (let i = 1; i < ring.length; i++) {
    const p = ring[i]!;
    if (p.on) {
      path += `L${xy(p)}`;
      continue;
    }
    const next = ring[(i + 1) % ring.length]!;
    path += `Q${xy(p)} ${xy(next.on ? next : between(p, next))}`;
    if (next.on) i += 1;
  }
  return `${path}Z`;
}
