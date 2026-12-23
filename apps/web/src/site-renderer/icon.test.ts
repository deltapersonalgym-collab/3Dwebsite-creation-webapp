import { createStarterDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { initialIcon, initialOf } from './icon';

describe('the first letter of a site name', () => {
  it.each([
    ['アトリエ光', 'ア'],
    ['  northlight', 'N'],
    ['élan vital', 'É'],
    ['3D Works', '3'],
    ['「ひかり」食堂', 'ひ'],
    ['빛나는 공방', '빛'],
    // What a company is, not what it is called
    ['株式会社青木建築', '青'],
    ['（株）ひかり', 'ひ'],
    ['㈱ミナト', 'ミ'],
    ['一般社団法人みどりの会', 'み'],
    ['NPO法人そら', 'そ'],
    ['주식회사 한빛', '한'],
    ['(주)하늘', '하'],
    ['The Iris Studio', 'I'],
    // Letters that only look like the beginning of such a word
    ['Theatre Nine', 'T'],
    ['株屋', '株'],
    // A part of a letter that stands by itself
    ['か\u3099らす工房', 'が'],
  ])('%s: %s', (name, letter) => expect(initialOf(name)).toBe(letter));

  it('is missing where a name has none', () => {
    expect(initialOf('★ ☆ ★')).toBeUndefined();
    expect(initialOf('株式会社')).toBe('株');
  });
});

describe('the icon that a site has by itself', () => {
  it('has the color and the typeface of the site, and can be read', () => {
    const doc = createStarterDocument({ name: '灯台', lang: 'ja' });
    doc.theme.colors.primary = '#ffd500';
    doc.theme.typography = { ...doc.theme.typography, headingFont: 'shippori', headingWeight: 400 };
    expect(initialIcon(doc, 'ja')).toEqual({
      letter: '灯',
      background: '#ffd500',
      color: '#111111',
      font: 'shippori',
      weight: 700,
    });
    doc.theme.colors.primary = '#12324a';
    doc.theme.typography.headingWeight = 800;
    expect(initialIcon(doc, 'ja')).toMatchObject({ color: '#ffffff', weight: 800 });
  });
});
