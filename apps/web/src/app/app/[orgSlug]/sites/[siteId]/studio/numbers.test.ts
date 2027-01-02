import { describe, expect, it } from 'vitest';
import { digitsOf, hexToHsv, hsvToHex, readHex, readNumber, round } from './numbers';

describe('typed numbers', () => {
  it.each([
    ['12', 12],
    ['１２．５', 12.5],
    [' 1,200 px', 1200],
    ['-0.5', -0.5],
    ['−3', -3],
    ['120/2', 60],
    ['10+5', 15],
    ['24*1.5', 36],
    ['.5', 0.5],
    ['90°', 90],
    ['50%', 50],
  ])('reads %s', (text, n) => expect(readNumber(text)).toBeCloseTo(n));

  it.each(['', 'abc', '1/0', '--2', '1+', '2px3'])('refuses %j', (text) =>
    expect(readNumber(text)).toBeNull(),
  );

  it('rounds to the step without leaving -0', () => {
    expect(digitsOf(0.05)).toBe(2);
    expect(digitsOf(5)).toBe(0);
    expect(round(0.1 + 0.2, 2)).toBe(0.3);
    expect(Object.is(round(-0.001, 2), 0)).toBe(true);
  });
});

describe('colors', () => {
  it('reads short, bare and full-width notations', () => {
    expect(readHex('#ABC')).toBe('#aabbcc');
    expect(readHex('2b8cff')).toBe('#2b8cff');
    expect(readHex('＃２Ｂ８ＣＦＦ')).toBe('#2b8cff');
    expect(readHex('#12345')).toBeNull();
    expect(readHex('red')).toBeNull();
  });

  it('survives the way through hue, saturation and value', () => {
    for (const hex of ['#000000', '#ffffff', '#2b8cff', '#ff4d4d', '#7ac943', '#808080', '#123456'])
      expect(hsvToHex(hexToHsv(hex))).toBe(hex);
  });
});
