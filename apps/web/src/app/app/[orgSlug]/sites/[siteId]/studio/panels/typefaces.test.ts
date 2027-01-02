import { BodyFont, FontFamily } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { forHeadingsOnly } from '@/site-renderer/fonts';
import { creditsOf, FACES } from './typefaces';

describe('the list of typefaces', () => {
  it('has each of them once, and those for headings in a group of their own', () => {
    const listed: string[] = FACES.flatMap(({ fonts }) => [...fonts]);
    expect(listed.toSorted()).toEqual(FontFamily.options.toSorted());
    for (const { group, fonts } of FACES)
      for (const font of fonts) {
        expect(forHeadingsOnly(font), font).toBe(group === 'headings');
        expect(BodyFont.safeParse(font).success, font).toBe(group !== 'headings');
      }
  });

  it('names the fonts of the language on the page', () => {
    const names = (lang: 'ja' | 'en' | 'ko', own = lang) =>
      creditsOf('noto', { lang, own }).map((c) => c.name);
    expect(names('ja')).toEqual(['Inter', 'Noto Sans JP']);
    expect(names('ko')).toEqual(['Inter', 'Noto Sans KR']);
    expect(names('ko', 'ja')).toEqual(['Inter', 'Noto Sans KR', 'Noto Sans JP']);
    expect(names('en')).toEqual(['Inter']);
  });
});
