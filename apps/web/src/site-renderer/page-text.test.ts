import { createPage, createSection, createStarterDocument, type Section } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { pageDescription, pageTitle } from './page-text';

const site = (name: string) => createStarterDocument({ name, lang: 'en' });
const pageWith = (title: string, ...sections: Section[]) => ({
  ...createPage({ title, slug: 'about', kind: 'about', lang: 'en' }),
  sections,
});
const hero = (subheading: string) => {
  const s = createSection('hero', 'en') as Extract<Section, { type: 'hero' }>;
  return { ...s, props: { ...s.props, subheading } };
};
const specs = (...rows: [string, string][]) => {
  const s = createSection('specs', 'en') as Extract<Section, { type: 'specs' }>;
  const list = rows.map(([label, value], i) => ({ id: `itm_row00000${i}`, label, value }));
  return { ...s, props: { ...s.props, rows: list } } as Section;
};

describe('titles and descriptions for search engines', () => {
  it('have the signs of their language between the parts', () => {
    expect(pageTitle(site('アトリエ光'), pageWith('会社案内'))).toBe('会社案内｜アトリエ光');
    expect(pageTitle(site('Northlight'), pageWith('About'))).toBe('About | Northlight');
    expect(pageTitle(site('한빛 공방'), pageWith('회사 소개'))).toBe('회사 소개 | 한빛 공방');

    const read = (page: ReturnType<typeof pageWith>) => pageDescription(site('x'), page).text;
    expect(read(pageWith('仕様', specs(['重さ', '320g'], ['色', '黒'])))).toBe(
      '仕様｜重さ：320g、色：黒',
    );
    expect(read(pageWith('Specs', specs(['Weight', '320 g'], ['Color', 'Black'])))).toBe(
      'Specs | Weight: 320 g, Color: Black',
    );
  });

  it('end with a sentence, or at least with a word', () => {
    const read = (text: string) =>
      pageDescription(site('x'), { ...pageWith('About', hero(text)), slug: '' }).text!;
    const sentence = 'We build lamps that follow the sun through the day and dim by themselves.';
    expect(read(`${sentence} ${sentence} ${sentence}`)).toBe(`${sentence} ${sentence}`);
    const long = read('A lamp that follows the sun through the day '.repeat(6));
    expect(long.length).toBeLessThanOrEqual(155);
    expect(long).toMatch(/ (?:A|lamp|that|follows|the|sun|through|day)…$/);
    // Japanese letters are twice as wide
    expect(read('あ'.repeat(300))).toBe(`${'あ'.repeat(119)}…`);
    expect(read(`${'あ'.repeat(80)}。${'い'.repeat(80)}`)).toBe(`${'あ'.repeat(80)}。`);
  });
});
