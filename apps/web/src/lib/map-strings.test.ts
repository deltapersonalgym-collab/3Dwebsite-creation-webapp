import { expect, it } from 'vitest';
import { mapStrings } from './map-strings';

it('changes texts at any depth, and keeps every part without one as the same object', () => {
  const before = { a: 'x', b: { c: ['x', 1, null] }, d: { e: 'y', f: undefined, g: true } };
  const after = mapStrings(before, (text) => (text === 'x' ? 'z' : text));
  expect(after).toEqual({ a: 'z', b: { c: ['z', 1, null] }, d: { e: 'y', f: undefined, g: true } });
  expect(after.d).toBe(before.d);
  expect(mapStrings(before, (text) => text)).toBe(before);
});
