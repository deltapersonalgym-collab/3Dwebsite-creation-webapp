import {
  applyOps,
  createScene,
  createSection,
  createStarterDocument,
  localizeDocument,
  newId,
  sourceHash,
  type EditOp,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { duplicatePageOps, duplicateSectionOps, swapCtaOps } from './doc-ops';
import { routeEdit } from './translate';

type Features = Extract<Section, { type: 'features' }>;

/** A Japanese site with an English version of everything the tests touch. */
function site() {
  let doc = createStarterDocument({ name: '青葉製作所' });
  const page = doc.pages[0]!;
  const features = createSection('features', 'ja') as Features;
  features.props.items = ['軽い', '静か', '長もち'].map((title) => ({
    id: newId('item'),
    title,
    body: `${title}の説明`,
  }));
  const scene = createScene('product_turntable', '製品', 'ja');
  doc = applyOps(doc, [
    { op: 'update_meta', changes: { languages: [{ lang: 'en', publish: false }] } },
    { op: 'add_section', pageId: page.id, section: features },
    { op: 'set_scene', pageId: page.id, scene },
  ]).document;
  const hero = doc.pages[0]!.sections.find((s) => s.type === 'hero')!;
  doc = applyOps(doc, [
    {
      op: 'update_section',
      pageId: page.id,
      sectionId: hero.id,
      changes: {
        props: {
          heading: '見出し',
          primaryCta: { label: '問い合わせ', action: { type: 'page', pageId: page.id } },
          secondaryCta: { label: '電話', action: { type: 'tel', number: '03-0000-0000' } },
        },
      },
    },
  ]).document;
  const words: Record<string, string> = {
    [`section:${hero.id}.props.heading`]: 'Heading',
    [`section:${hero.id}.props.primaryCta.label`]: 'Contact',
    [`section:${hero.id}.props.secondaryCta.label`]: 'Call',
    ...Object.fromEntries(
      features.props.items.flatMap((it, i) => [
        [`section:${features.id}.props.items[${it.id}].title`, ['Light', 'Quiet', 'Durable'][i]!],
        [`section:${features.id}.props.items[${it.id}].body`, `Body ${i}`],
      ]),
    ),
  };
  doc = applyOps(doc, [
    {
      op: 'set_translations',
      lang: 'en',
      entries: Object.fromEntries(
        Object.entries(words).map(([k, v]) => [k, { v, s: 'approved', h: sourceHash('') }]),
      ),
    },
  ]).document;
  return { doc, pageId: page.id, heroId: hero.id, featuresId: features.id };
}

const run = (doc: SiteDocument, ops: EditOp[], scope: 'all' | 'lang' = 'all') => {
  const r = routeEdit(doc, 'en', ops, scope);
  if (r.kind === 'invalid') throw new Error(r.message);
  return { kind: r.kind, doc: applyOps(doc, r.ops).document };
};
const titles = (doc: SiteDocument, id: string) =>
  (doc.pages[0]!.sections.find((s) => s.id === id) as Features).props.items.map((i) => i.title);
const hero = (doc: SiteDocument) =>
  doc.pages[0]!.sections.find((s) => s.type === 'hero') as Extract<Section, { type: 'hero' }>;

describe('edits on a translated page', () => {
  it('keeps the source text when a list is reordered or shortened', () => {
    const { doc, pageId, featuresId } = site();
    const shown = localizeDocument(doc, 'en');
    const items = (shown.pages[0]!.sections.find((s) => s.id === featuresId) as Features).props
      .items;
    expect(items.map((i) => i.title)).toEqual(['Light', 'Quiet', 'Durable']);
    const set = (next: typeof items): EditOp[] => [
      { op: 'update_section', pageId, sectionId: featuresId, changes: { props: { items: next } } },
    ];
    const reversed = run(doc, set([...items].reverse()));
    expect(reversed.kind).toBe('base');
    expect(titles(reversed.doc, featuresId)).toEqual(['長もち', '静か', '軽い']);
    expect(titles(localizeDocument(reversed.doc, 'en'), featuresId)).toEqual([
      'Durable',
      'Quiet',
      'Light',
    ]);
    const shorter = run(doc, set(items.slice(1)));
    expect(titles(shorter.doc, featuresId)).toEqual(['静か', '長もち']);
  });

  it('sends text to the translation only', () => {
    const { doc, pageId, heroId } = site();
    const r = run(doc, [
      {
        op: 'update_section',
        pageId,
        sectionId: heroId,
        changes: { props: { heading: 'New heading' } },
      },
    ]);
    expect(r.kind).toBe('translation');
    expect(hero(r.doc).props.heading).toBe('見出し');
    expect(hero(localizeDocument(r.doc, 'en')).props.heading).toBe('New heading');
  });

  it('saves text and structure of one edit where each belongs', () => {
    const { doc, pageId, featuresId } = site();
    const shown = localizeDocument(doc, 'en');
    const items = (shown.pages[0]!.sections.find((s) => s.id === featuresId) as Features).props
      .items;
    const r = run(doc, [
      {
        op: 'update_section',
        pageId,
        sectionId: featuresId,
        changes: { props: { items: [{ ...items[1]!, title: 'Silent' }, items[0]!] } },
      },
    ]);
    expect(r.kind).toBe('both');
    expect(titles(r.doc, featuresId)).toEqual(['静か', '軽い']);
    expect(titles(localizeDocument(r.doc, 'en'), featuresId)).toEqual(['Silent', 'Light']);
  });

  it('keeps the source label when a destination changes', () => {
    const { doc, pageId, heroId } = site();
    const r = run(doc, [
      {
        op: 'update_section',
        pageId,
        sectionId: heroId,
        changes: {
          props: {
            primaryCta: { label: 'Contact', action: { type: 'tel', number: '03-1111-1111' } },
          },
        },
      },
    ]);
    expect(r.kind).toBe('base');
    expect(hero(r.doc).props.primaryCta).toEqual({
      label: '問い合わせ',
      action: { type: 'tel', number: '03-1111-1111' },
    });
  });

  it('writes nothing to the source when an edit changes nothing', () => {
    const { doc, pageId, heroId } = site();
    const r = run(doc, [
      {
        op: 'update_section',
        pageId,
        sectionId: heroId,
        changes: { props: { heading: 'Heading' } },
      },
    ]);
    expect(hero(r.doc).props.heading).toBe('見出し');
  });

  it('separates 3D settings of one language from those of all languages', () => {
    const { doc, pageId } = site();
    const speed = (d: SiteDocument) => d.pages[0]!.scene!.motion.rotateSpeed;
    const before = speed(doc);
    const slow: EditOp[] = [
      { op: 'update_scene', pageId, changes: { motion: { rotateSpeed: 1 } } },
    ];
    const own = run(doc, slow, 'lang');
    expect(speed(own.doc)).toBe(before);
    expect(speed(localizeDocument(own.doc, 'en'))).toBe(1);
    // For every language: the setting of its own gives way, so the page shows what was chosen
    const all = run(
      own.doc,
      [{ op: 'update_scene', pageId, changes: { motion: { rotateSpeed: 5 } } }],
      'all',
    );
    expect(speed(all.doc)).toBe(5);
    expect(speed(localizeDocument(all.doc, 'en'))).toBe(5);
    // Replacing the scene does not turn the setting of one language into that of all
    const shown = localizeDocument(own.doc, 'en').pages[0]!.scene!;
    const replaced = run(own.doc, [
      { op: 'set_scene', pageId, scene: { ...shown, preset: 'spatial_exhibit' } },
    ]);
    expect(speed(replaced.doc)).toBe(before);
    expect(replaced.doc.pages[0]!.scene!.preset).toBe('spatial_exhibit');
    expect(speed(localizeDocument(replaced.doc, 'en'))).toBe(1);
  });

  it('refuses a 3D structure for one language', () => {
    const { doc, pageId } = site();
    expect(
      routeEdit(
        doc,
        'en',
        [{ op: 'update_scene', pageId, changes: { stage: { shadow: 'none' } } }],
        'lang',
      ),
    ).toMatchObject({ kind: 'invalid' });
  });
});

describe('edits of the source together with its translations', () => {
  it('swaps both buttons in every language', () => {
    const { doc, pageId, heroId } = site();
    const next = applyOps(doc, swapCtaOps(doc, pageId, heroId)!).document;
    expect(hero(next).props.primaryCta).toMatchObject({ label: '電話', action: { type: 'tel' } });
    expect(hero(next).props.secondaryCta).toMatchObject({ label: '問い合わせ' });
    const en = hero(localizeDocument(next, 'en'));
    expect(en.props.primaryCta!.label).toBe('Call');
    expect(en.props.secondaryCta!.label).toBe('Contact');
  });

  it('copies a section with its translations and with IDs of its own', () => {
    const { doc, pageId, featuresId } = site();
    const copy = duplicateSectionOps(doc, pageId, featuresId)!;
    const next = applyOps(doc, copy.ops).document;
    const order = next.pages[0]!.sections.map((s) => s.id);
    expect(order.indexOf(copy.id)).toBe(order.indexOf(featuresId) + 1);
    expect(titles(next, copy.id)).toEqual(['軽い', '静か', '長もち']);
    expect(titles(localizeDocument(next, 'en'), copy.id)).toEqual(['Light', 'Quiet', 'Durable']);
    expect(titles(localizeDocument(next, 'en'), featuresId)).toEqual(['Light', 'Quiet', 'Durable']);
  });

  it('copies a page to a free address', () => {
    const { doc, pageId } = site();
    const copy = duplicatePageOps(doc, pageId, (n) => `${n}のコピー`)!;
    const next = applyOps(doc, copy.ops).document;
    const page = next.pages.find((p) => p.id === copy.id)!;
    expect(page.slug).toBe('home-copy');
    expect(page.kind).toBe('custom');
    expect(page.title).toBe(`${doc.pages[0]!.title}のコピー`);
    expect(page.scene!.id).not.toBe(doc.pages[0]!.scene!.id);
    const again = applyOps(next, duplicatePageOps(next, pageId, (n) => n)!.ops).document;
    expect(again.pages.map((p) => p.slug)).toContain('home-copy-2');
  });
});
