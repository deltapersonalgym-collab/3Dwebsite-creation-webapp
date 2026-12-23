import {
  applyOps,
  createSection,
  createStarterDocument,
  sourceHash,
  type BasicSectionType,
  type EditOp,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { duplicateEntryOps, entryOf, moveEntryOps, removeElementOps, swapCtaOps } from './doc-ops';
import { textFieldsOf } from './model';

/** Entries for the lists that start out empty. */
const ENTRIES: Partial<Record<BasicSectionType, Record<string, object[]>>> = {
  features: {
    items: [
      { id: 'itm_aaaaaa01', title: '軽い', body: '軽さの説明' },
      { id: 'itm_aaaaaa02', title: '静か', body: '' },
      { id: 'itm_aaaaaa03', title: '長もち', body: '寿命の説明' },
    ],
  },
  cases: {
    items: [
      { id: 'itm_aaaaaa01', title: '工場', summary: '説明' },
      { id: 'itm_aaaaaa02', title: '店舗', summary: '' },
    ],
  },
  faq: {
    items: [
      { id: 'itm_aaaaaa01', question: '納期は？', answer: '2週間です' },
      { id: 'itm_aaaaaa02', question: '送料は？', answer: '' },
    ],
  },
  gallery: {
    images: [
      {
        id: 'itm_aaaaaa01',
        asset: { assetId: '00000000-0000-4000-8000-000000000001' },
        alt: '',
        caption: '外観',
      },
    ],
  },
};
const withSection = (type: BasicSectionType) => {
  const start = createStarterDocument({ name: 'Test' });
  const pageId = start.pages[0]!.id;
  const section = createSection(type, 'ja');
  Object.assign(section.props, structuredClone(ENTRIES[type]));
  const doc = applyOps(start, [{ op: 'add_section', pageId, section, index: 0 }]).document;
  return { doc, pageId, id: section.id };
};
const sectionOf = (doc: SiteDocument, id: string) =>
  doc.pages.flatMap((p) => p.sections).find((s) => s.id === id)!;
const run = (doc: SiteDocument, ops: EditOp[]) => applyOps(doc, ops).document;
const list = (s: Section, key: string) =>
  (s.props as unknown as Record<string, { id: string }[]>)[key]!;

describe('entries of a list', () => {
  it('move one place and stop at the ends', () => {
    const { doc, pageId, id } = withSection('features');
    const items = list(sectionOf(doc, id), 'items');
    const path = `props.items[${items[0]!.id}].title`;
    const next = run(doc, moveEntryOps(sectionOf(doc, id), pageId, path, 1)!);
    expect(list(sectionOf(next, id), 'items').map((x) => x.id)).toEqual(
      [items[1], items[0], ...items.slice(2)].map((x) => x!.id),
    );
    expect(moveEntryOps(sectionOf(doc, id), pageId, path, -1)).toBeNull();
  });

  it('are copied with their translations', () => {
    const { doc, pageId, id } = withSection('faq');
    const item = list(sectionOf(doc, id), 'items')[0]!;
    const key = `section:${id}.props.items[${item.id}].question`;
    const translated = run(doc, [
      { op: 'update_meta', changes: { languages: [{ lang: 'en', publish: false }] } },
      {
        op: 'set_translations',
        lang: 'en',
        entries: { [key]: { v: 'How long does it take?', s: 'approved', h: sourceHash('') } },
      },
    ]);
    const path = `props.items[${item.id}].question`;
    const copy = duplicateEntryOps(translated, sectionOf(translated, id), pageId, path)!;
    const next = run(translated, copy.ops);
    const items = list(sectionOf(next, id), 'items');
    expect(items).toHaveLength(3);
    expect(items[1]!.id).not.toBe(item.id);
    expect(items[1]).toEqual({ ...item, id: items[1]!.id });
    expect(copy.path).toBe(`props.items[${items[1]!.id}].question`);
    expect(next.translations?.en?.[`section:${id}.${copy.path}`]?.v).toBe('How long does it take?');
    expect(next.translations?.en?.[key]?.v).toBe('How long does it take?');
  });

  it('are found from any of their elements', () => {
    const { doc, id } = withSection('features');
    const s = sectionOf(doc, id);
    const item = list(s, 'items')[1]!;
    expect(entryOf(s, `props.items[${item.id}].body`)?.index).toBe(1);
    expect(entryOf(s, 'props.heading')).toBeNull();
    expect(entryOf(s, 'props.items[itm_gone00].body')).toBeNull();
  });
});

describe('taking an element away', () => {
  const TYPES: BasicSectionType[] = [
    'hero',
    'text',
    'features',
    'specs',
    'gallery',
    'cases',
    'cta',
    'contact_form',
    'faq',
  ];
  it.each(TYPES)('leaves a %s the document accepts, or does nothing', (type) => {
    const { doc, pageId, id } = withSection(type);
    for (const f of textFieldsOf(sectionOf(doc, id))) {
      const ops = removeElementOps(sectionOf(doc, id), pageId, f.path);
      if (!ops) {
        expect(f.required).toBe(true);
        continue;
      }
      const next = sectionOf(run(doc, ops), id);
      const entry = entryOf(sectionOf(doc, id), f.path);
      if (entry && f.required)
        expect(list(next, entry.list)).toHaveLength(entry.entries.length - 1);
    }
  });
  it('keeps the main button of a call to action', () => {
    const { doc, pageId, id } = withSection('cta');
    expect(removeElementOps(sectionOf(doc, id), pageId, 'props.primary')).toBeNull();
  });
  it('takes a picture out of a gallery together with its caption', () => {
    const { doc, pageId, id } = withSection('gallery');
    const path = 'props.images[itm_aaaaaa01].asset';
    const next = run(doc, removeElementOps(sectionOf(doc, id), pageId, path)!);
    expect(list(sectionOf(next, id), 'images')).toEqual([]);
  });
  it('takes a button and a picture out of a hero', () => {
    const { doc, pageId, id } = withSection('hero');
    const asset = '00000000-0000-4000-8000-000000000001';
    const full = run(doc, [
      {
        op: 'update_section',
        pageId,
        sectionId: id,
        changes: { props: { media: { assetId: asset } } },
      },
    ]);
    const bare = [
      ...removeElementOps(sectionOf(full, id), pageId, 'props.media')!,
      ...removeElementOps(sectionOf(full, id), pageId, 'props.primaryCta')!,
    ];
    const { props } = sectionOf(run(full, bare), id) as Extract<Section, { type: 'hero' }>;
    expect(props.media).toBeUndefined();
    expect(props.primaryCta).toBeUndefined();
  });
  it('keeps the last field of a form', () => {
    const { doc, pageId, id } = withSection('contact_form');
    let cur = doc;
    for (;;) {
      const s = sectionOf(cur, id);
      const fields = list(s, 'fields');
      const ops = removeElementOps(s, pageId, `props.fields[${fields[0]!.id}].label`);
      if (!ops) {
        expect(fields).toHaveLength(1);
        break;
      }
      cur = run(cur, ops);
    }
  });
});

describe('two buttons', () => {
  it('trade places only when there are two', () => {
    const { doc, pageId, id } = withSection('cta');
    expect(swapCtaOps(doc, pageId, id)).toBeNull();
  });
  it('trade places with everything they carry, and back again', () => {
    const { doc, pageId, id } = withSection('cta');
    const buttons = {
      primary: { label: 'A', action: { type: 'section' as const, sectionId: id } },
      secondary: { label: 'B', action: { type: 'tel' as const, number: '03-1234-5678' } },
    };
    const before = run(doc, [
      { op: 'update_section', pageId, sectionId: id, changes: { props: buttons } },
    ]);
    const { document, inverse } = applyOps(before, swapCtaOps(before, pageId, id)!);
    expect(sectionOf(document, id).props).toMatchObject({
      primary: buttons.secondary,
      secondary: buttons.primary,
    });
    expect(applyOps(document, inverse).document).toEqual(before);
  });
});
