import { Blob, DrawFuncs, Face, Font } from 'harfbuzzjs';
import { describe, expect, it } from 'vitest';
import type { FaceId } from './families';
import { fontLibrary } from './library';
import { outlineOf } from './outline';
import { packageFonts } from './packages';
import { glyphsOf } from './sfnt';

const library = fontLibrary(packageFonts());

type Pair = [number, number];
const curve = (a: Pair, c: Pair, b: Pair): Pair[] =>
  Array.from({ length: 16 }, (_, i) => {
    const t = (i + 1) / 16;
    const at = (n: 0 | 1) => (1 - t) ** 2 * a[n] + 2 * t * (1 - t) * c[n] + t ** 2 * b[n];
    return [at(0), at(1)];
  });

/** The contours of an SVG path of ours as polygons. */
function polygonsOf(path: string): Pair[][] {
  return path
    .split('Z')
    .filter(Boolean)
    .map((contour) => {
      const points: Pair[] = [];
      for (const [, kind, numbers] of contour.matchAll(/([MLQ])([^MLQ]+)/g)) {
        const [x, y, u, v] = numbers!.trim().split(' ').map(Number) as [number, number, number, number]; // prettier-ignore
        if (kind === 'Q') points.push(...curve(points.at(-1)!, [x, y], [u, v]));
        else points.push([x, y]);
      }
      return points;
    });
}

/** The same letter as HarfBuzz draws it. */
function drawnByHarfbuzz(file: Buffer, character: number): Pair[][] {
  const font = new Font(new Face(new Blob(new Uint8Array(file)), 0));
  const all: Pair[][] = [];
  const draw = new DrawFuncs();
  draw.setMoveToFunc((x, y) => void all.push([[x, y]]));
  draw.setLineToFunc((x, y) => void all.at(-1)!.push([x, y]));
  draw.setQuadraticToFunc((cx, cy, x, y) => {
    const contour = all.at(-1)!;
    contour.push(...curve(contour.at(-1)!, [cx, cy], [x, y]));
  });
  draw.setClosePathFunc(() => undefined);
  font.drawGlyph(glyphsOf(file).get(character)!, draw);
  return all;
}

const areaOf = (polygons: Pair[][]) =>
  polygons.reduce(
    (sum, points) =>
      sum +
      points.reduce((s, [x, y], i) => {
        const [u, v] = points[(i + 1) % points.length]!;
        return s + (x * v - u * y) / 2;
      }, 0),
    0,
  );
const boxOf = (polygons: Pair[][]) => {
  const [xs, ys] = [0, 1].map((n) => polygons.flat().map((p) => p[n]!)) as [number[], number[]];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

describe('the outline of a letter', () => {
  it.each<[FaceId, string]>([
    ['geo-ja-700', 'アひ光'],
    ['book-ja-700', '青響一'],
    ['heavy-ja-900', '書'],
    ['geo-ko-700', '빛한'],
    ['book-ko-700', '글'],
    // Letters with accents are put together from two glyphs
    ['calm-la-700', 'WQÉÅ3'],
    ['book-la-700', 'ÑÜ'],
    // Cut from a variable typeface
    ['wide-la-700', 'NÖ'],
  ])('is the one HarfBuzz draws (%s)', async (face, letters) => {
    for (const letter of letters) {
      const character = letter.codePointAt(0)!;
      const file = await library.cut(face, [character]);
      const outline = outlineOf(file, character)!;
      const [ours, theirs] = [polygonsOf(outline.path), drawnByHarfbuzz(file, character)];
      expect(ours, letter).toHaveLength(theirs.length);
      const area = areaOf(theirs);
      expect(Math.abs(area)).toBeGreaterThan(1000);
      expect(Math.abs(areaOf(ours) / area - 1), `area of ${letter}`).toBeLessThan(0.001);
      // What a font says about the size of a letter may count points that only pull a curve
      const { left, bottom, right, top } = outline;
      const [drawn, said, box] = [boxOf(ours), [left, bottom, right, top], boxOf(theirs)];
      box.forEach((v, i) => {
        expect(Math.abs(drawn[i]! - v), letter).toBeLessThan(0.1);
        expect(Math.abs(said[i]! - v), letter).toBeLessThan(10);
      });
    }
  });

  it('is nothing for a letter that the font does not have, or that cannot be seen', async () => {
    const file = await library.cut('geo-ja-700', [0x20, 0x41]);
    expect(outlineOf(file, 0x41)).toBeDefined();
    expect(outlineOf(file, 0x20)).toBeUndefined();
    expect(outlineOf(file, 0x42)).toBeUndefined();
  });
});
