import { describe, expect, it } from 'vitest';
import { MEASURED } from './measured';

describe('the numbers about loading on the front page', () => {
  it('are those of a real measurement', () => {
    expect(MEASURED.seconds).toBeGreaterThan(0);
    expect(MEASURED.before).toBeGreaterThan(0);
    expect(MEASURED.runs).toBeGreaterThanOrEqual(5);
    expect(Date.parse(MEASURED.date)).toBeLessThanOrEqual(Date.now());
  });

  it('still say what the text beside them says: little comes before the 3D, most of it later', () => {
    expect(MEASURED.before).toBeLessThan(MEASURED.after);
  });
});
