import { describe, expect, it } from 'vitest';
import { formatBytes } from './format';

describe('formatBytes', () => {
  it('uses the unit that suits the size', () => {
    expect(formatBytes(312, 'en')).toBe('1 kB');
    expect(formatBytes(48 * 1024, 'ja')).toBe('48 KB');
    expect(formatBytes(2.44 * 1024 * 1024, 'ja')).toBe('2.4 MB');
    expect(formatBytes(311.7 * 1024 * 1024, 'en')).toBe('312 MB');
  });
});
