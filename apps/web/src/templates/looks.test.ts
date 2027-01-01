import { createStarterDocument, newId, SITE_LANGS, validateDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { contrast, readableOn } from '@/site-renderer/tone';
import { TEMPLATE_KEYS } from '.';
import { isColor, lookColors, lookDetail, lookHome, lookScene, lookStyles, SHOWS } from './looks';
import { sayIn } from './scenes';
import { partsOf, SUBJECT_KEYS, SUBJECT_MEANING, type Chosen } from './subjects';

/** Colors a model is likely to name: dull, loud, light and dark ones. */
const COLORS = [
  '#7b4a2b',
  '#e0532f',
  '#f2c14e',
  '#3156d3',
  '#4f7d4a',
  '#1b1f3a',
  '#f3b6c4',
  '#b7e4c7',
];
const MOODS = [false, true];

const sectionIds = Array.from({ length: 4 }, () => newId('section'));
function siteWith(key: (typeof TEMPLATE_KEYS)[number], subjects: Chosen[], dark: boolean) {
  const doc = createStarterDocument({ name: 'Acme', lang: 'ja' });
  const page = doc.pages[0]!;
  const color = COLORS[SUBJECT_KEYS.indexOf(subjects[0]!.key) % COLORS.length]!;
  const ids = page.sections.slice(0, 1).map((s) => s.id);
  page.scene = {
    id: newId('scene'),
    alt: 'Acme',
    ...lookScene(key, { color, dark, subjects, say: sayIn('ja'), sectionIds: ids }),
  };
  return doc;
}

describe('the things an AI can put on a stage', () => {
  it('are explained to it, one by one', () => {
    expect(Object.keys(SUBJECT_MEANING)).toEqual([...SUBJECT_KEYS]);
    expect(new Set(Object.values(SUBJECT_MEANING)).size).toBe(SUBJECT_KEYS.length);
  });

  it.each(TEMPLATE_KEYS)(
    'make a valid page in the look %s, each of them and by day and night',
    (key) => {
      for (const dark of MOODS)
        for (const [i, item] of SUBJECT_KEYS.entries()) {
          const next = (n: number) => ({ key: SUBJECT_KEYS[(i + n) % SUBJECT_KEYS.length]! });
          for (const subjects of [[{ key: item }], [{ key: item }, next(1), next(2)]]) {
            const doc = siteWith(key, subjects, dark);
            const checked = validateDocument(doc);
            expect({ item, issues: checked.ok ? [] : checked.issues }).toEqual({
              item,
              issues: [],
            });
            const { objects = [] } = doc.pages[0]!.scene!;
            expect(objects.length, `${key} ${item}`).toBeGreaterThan(0);
            // Every object costs a visitor time
            expect(objects.length, `${key} ${item}`).toBeLessThanOrEqual(12);
            expect(new Set(objects.map((o) => o.id)).size).toBe(objects.length);
          }
        }
    },
  );

  it.each(TEMPLATE_KEYS)(
    'stand alone in the same place on the page about them, in the look %s',
    (key) => {
      for (const dark of MOODS)
        for (const item of SUBJECT_KEYS) {
          const doc = siteWith(key, [{ key: item }, { key: 'sphere' }], dark);
          const input = {
            color: '#7b4a2b',
            dark,
            subjects: [{ key: item }, { key: 'sphere' }] satisfies Chosen[],
            say: sayIn('ja'),
            sectionIds,
          };
          const scene = lookDetail(key, input);
          doc.pages[0]!.scene = { id: newId('scene'), alt: 'Acme', ...scene };
          const checked = validateDocument(doc);
          expect({ item, issues: checked.ok ? [] : checked.issues }).toEqual({ item, issues: [] });
          expect(scene.objects).toHaveLength(partsOf(item));
          expect(scene.background).toEqual(lookScene(key, input).background);
          expect(scene.steps).toBeUndefined();
        }
    },
  );

  it.each(TEMPLATE_KEYS)('can be shown in every way in the look %s', (key) => {
    const PRESET = {
      thing: 'product_turntable',
      turn: 'product_turntable',
      scroll: 'scroll_explainer',
      room: 'spatial_exhibit',
    } as const;
    for (const show of SHOWS) {
      const subjects: Chosen[] = [{ key: 'tower' }, { key: 'sphere' }];
      const input = { color: '#7b4a2b', subjects, say: sayIn('ja'), sectionIds: [] as string[] };
      const doc = siteWith(key, subjects, false);
      input.sectionIds = doc.pages[0]!.sections.map((s) => s.id);
      const scene = lookHome(key, input, show);
      doc.pages[0]!.scene = { id: newId('scene'), alt: 'Acme', ...scene };
      const checked = validateDocument(doc);
      expect(checked.ok ? [] : checked.issues, `${key} ${show}`).toEqual([]);
      expect(scene.preset).toBe(PRESET[show]);
      // Long fractions look like phone numbers to the check for invented contacts
      expect(JSON.stringify(scene.objects)).not.toMatch(/\.\d{5}/);
    }
  });

  it('have names in every language of a site', () => {
    for (const lang of SITE_LANGS) {
      const names = lookScene('shop', {
        color: '#7b4a2b',
        dark: false,
        subjects: [{ key: 'cup' }],
        say: sayIn(lang),
        sectionIds,
      }).objects!.map((o) => o.name);
      expect(names.every(Boolean)).toBe(true);
    }
  });
});

describe('the colors of a look', () => {
  it.each(TEMPLATE_KEYS)('%s can be read, whatever color the AI names', (key) => {
    for (const color of COLORS)
      for (const dark of MOODS) {
        const c = lookColors(key, color, dark);
        const where = `${key} ${color} ${dark}`;
        expect(contrast(c.text, c.background), where).toBeGreaterThanOrEqual(7);
        expect(contrast(c.text, c.surface), where).toBeGreaterThanOrEqual(4.5);
        // The button has to be found
        expect(contrast(c.primary, c.background), where).toBeGreaterThanOrEqual(3);
        expect(contrast(readableOn(c.primary, '#ffffff'), c.primary), where).toBeGreaterThanOrEqual(
          4.5,
        );
      }
  });

  it('are not built on a gray', () => {
    for (const gray of ['#000000', '#ffffff', '#808080', '#16171a'])
      expect(isColor(gray)).toBe(false);
    for (const color of COLORS) expect(isColor(color)).toBe(true);
  });
});

describe('the layout of a look', () => {
  it.each(TEMPLATE_KEYS)('%s gives every section its place and fills one at most', (key) => {
    const types = ['hero', 'features', 'text', 'specs', 'specs', 'faq', 'cta'] as const;
    const home = lookStyles(key, [...types], { home: true, surface: '#eeeeee' });
    expect(home).toHaveLength(types.length);
    expect(home.filter((s) => s?.background).length).toBeLessThanOrEqual(1);
    const other = lookStyles(key, ['features', 'faq'], { home: false, surface: '#eeeeee' });
    // Nothing of a page without 3D hides behind the navigation
    expect(other[0]?.padTop).toBe(72);
  });
});
