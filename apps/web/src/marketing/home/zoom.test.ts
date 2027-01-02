import { describe, expect, it } from 'vitest';
import { eased, overPage, pageIn, stepBack } from './zoom';

const screen = { width: 1440, height: 900 };
const studio = { x: 24, y: 72, width: 1392, height: 740 };
const page = pageIn(studio, screen);
const at = (way: number) => stepBack(studio, page, screen, way);

describe('stepping back from the page to the studio', () => {
  it('starts with the page exactly over the window', () => {
    const over = overPage(studio, page, screen, at(0));
    expect(over.scale).toBeCloseTo(1, 12);
    expect(over.x).toBeCloseTo(0, 9);
    expect(over.y).toBeCloseTo(0, 9);
  });

  it('ends with the studio untouched', () => {
    expect(at(1)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(overPage(studio, page, screen, at(1))).toEqual({
      scale: page.width / screen.width,
      x: studio.x + page.x,
      y: studio.y + page.y,
    });
  });

  it('keeps one point of the window where it is', () => {
    const { scale, x, y } = at(0);
    const still = { x: x / (1 - scale), y: y / (1 - scale) };
    for (const way of [0.1, 0.35, 0.5, 0.8, 0.99]) {
      const v = at(way);
      expect(still.x * v.scale + v.x).toBeCloseTo(still.x, 9);
      expect(still.y * v.scale + v.y).toBeCloseTo(still.y, 9);
    }
  });

  it('shrinks by the same factor for the same distance', () => {
    const steps = [0, 0.25, 0.5, 0.75, 1].map((w) => at(w).scale);
    const by = steps.slice(1).map((s, i) => steps[i]! / s);
    for (const b of by) expect(b).toBeCloseTo(by[0]!, 9);
  });

  it('eases both ends', () => {
    expect([eased(-1), eased(0), eased(0.5), eased(1), eased(2)]).toEqual([0, 0, 0.5, 1, 1]);
    expect(eased(0.1)).toBeLessThan(0.05);
  });
});
