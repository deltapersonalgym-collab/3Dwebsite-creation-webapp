import { describe, expect, it } from 'vitest';
import { contrast } from '@/site-renderer/tone';
import { PALETTES } from './palettes';

describe('color sets', () => {
  it.each(PALETTES.map((p, i) => [i + 1, p] as const))('set %i is readable', (_n, p) => {
    for (const on of [p.background, p.surface]) {
      expect(contrast(p.text, on)).toBeGreaterThanOrEqual(7);
      expect(contrast(p.mutedText, on)).toBeGreaterThanOrEqual(4.5);
      // Buttons have to stand out from what is behind them
      expect(contrast(p.primary, on)).toBeGreaterThanOrEqual(3);
    }
  });
});
