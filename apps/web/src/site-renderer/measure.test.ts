import { describe, expect, it } from 'vitest';
import { unbrokenWidth } from './measure';

describe('widest part of a heading that stays on one line', () => {
  it('is a phrase in Japanese', () => {
    const width = unbrokenWidth('立体で考える、デザイン事務所。', 'ja');
    // Eight letters: the second phrase with its full stop
    expect(width).toBeGreaterThan(8);
    expect(width).toBeLessThan(8.5);
    expect(unbrokenWidth('立体で考える、', 'ja')).toBeLessThan(width);
  });

  it('is a word where spaces are written', () => {
    const word = unbrokenWidth('documentation', 'en');
    expect(unbrokenWidth('Read the documentation first', 'en')).toBeCloseTo(word);
    expect(unbrokenWidth('a b c', 'en')).toBeLessThan(1);
    expect(unbrokenWidth('입체로 생각하는 사무소', 'ko')).toBeCloseTo(
      unbrokenWidth('생각하는', 'ko'),
    );
  });

  it('is a line where the line breaks are written', () => {
    const words = unbrokenWidth('Build your website in 3D.', 'en');
    const lines = unbrokenWidth('Build your\nwebsite in 3D.', 'en');
    expect(lines).toBeGreaterThan(words + 2);
    expect(unbrokenWidth('website in 3D.\nBuild your', 'en')).toBe(lines);
    // The words of a line that is too long
    expect(unbrokenWidth('Short\nA second line that is far too long', 'en')).toBeCloseTo(
      unbrokenWidth('second', 'en'),
    );
    expect(unbrokenWidth('短い、\nとても長くて一行には入りきらない見出し', 'ja')).toBeCloseTo(
      unbrokenWidth('短い、', 'ja'),
    );
  });

  it('counts the letter spacing', () => {
    expect(unbrokenWidth('見本', 'ja', 0.1)).toBeCloseTo(unbrokenWidth('見本', 'ja') + 0.2 * 1.03);
    expect(unbrokenWidth('sample', 'en', -0.03)).toBeLessThan(unbrokenWidth('sample', 'en'));
  });

  it('leaves out what does not fit on a line anyway', () => {
    expect(unbrokenWidth('とても長くて一行には入りきらない見出し', 'ja')).toBe(0);
    expect(unbrokenWidth('短い、とても長くて一行には入りきらない見出し', 'ja')).toBeGreaterThan(2);
    expect(unbrokenWidth('', 'en')).toBe(0);
  });
});
