import { describe, expect, it } from 'vitest';
import { oneLine } from './one-line';

describe('oneLine', () => {
  it('joins Japanese without a space, the other languages with one', () => {
    expect(oneLine('音を、\n部屋の真ん中に。')).toBe('音を、部屋の真ん中に。');
    expect(oneLine('소리를,\n방 한가운데에.')).toBe('소리를, 방 한가운데에.');
    expect(oneLine('Sound from\n  the middle')).toBe('Sound from the middle');
    expect(oneLine('新しい\nvoxigon')).toBe('新しいvoxigon');
  });

  it('leaves a single line as it is', () => {
    expect(oneLine('Two  words')).toBe('Two  words');
    expect(oneLine(' 見出し\n')).toBe('見出し');
  });
});
