import { describe, expect, it } from 'vitest';
import { phrases, unbroken } from './measure';

const unbrokenWidth = (...of: Parameters<typeof unbroken>) => unbroken(...of).widest;

describe('phrases of a Japanese text', () => {
  it('end after a comma or a full stop', () => {
    expect(phrases('立体で考える、デザイン事務所。')).toEqual([
      '立体で考える、',
      'デザイン事務所。',
    ]);
    expect(phrases('図面。模型！家具？全部、つくる')).toEqual([
      '図面。',
      '模型！',
      '家具？',
      '全部、',
      'つくる',
    ]);
  });

  it('do not end where the next line would begin with a mark that belongs to them', () => {
    for (const text of [
      '「できます。」と言う',
      'えっ！？',
      '音を、\n部屋に',
      'はい。（はい、）',
      '一つ。・',
    ])
      expect(phrases(text), text).toEqual(
        text === 'はい。（はい、）' ? ['はい。', '（はい、）'] : [text],
      );
  });

  it('are together the text, whatever it is', () => {
    for (const text of ['', '、', '。。。', ' 音を、 部屋に ', 'a, b. c', '見出し\n\n二行目、続き'])
      expect(phrases(text).join('')).toBe(text);
  });
});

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

  it('is all that a no-break space holds together', () => {
    const together = unbrokenWidth('소리를, 방\u00a0한가운데에.', 'ko');
    expect(together).toBeGreaterThan(unbrokenWidth('소리를, 방 한가운데에.', 'ko') + 1);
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

  it('counts the gap that the browser sets between Japanese and Latin letters', () => {
    const apart = unbrokenWidth('3', 'ja') + unbrokenWidth('月', 'ja');
    expect(unbrokenWidth('3月', 'ja')).toBeCloseTo(apart + 0.125 * 1.03);
    expect(unbrokenWidth('月3月', 'ja')).toBeCloseTo(
      apart + unbrokenWidth('月', 'ja') + 0.25 * 1.03,
    );
    expect(unbrokenWidth('月、3', 'ja')).toBeCloseTo(unbrokenWidth('月、', 'ja'));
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

  it('knows whether every part fits on a line', () => {
    expect(unbroken('音を、部屋の真ん中に。', 'ja').whole).toBe(true);
    expect(unbroken('つくる人の見本市', 'ja').whole).toBe(true);
    expect(unbroken('短い、とても長くて一行には入りきらない見出し', 'ja').whole).toBe(false);
    expect(unbroken('', 'ja').whole).toBe(false);
  });
});
