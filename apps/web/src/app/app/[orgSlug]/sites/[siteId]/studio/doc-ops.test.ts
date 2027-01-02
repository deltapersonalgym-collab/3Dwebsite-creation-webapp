import {
  applyOps,
  createPage,
  createScene,
  createSection,
  createStarterDocument,
  sourceHash,
  type BasicSectionType,
  type Cta,
  type EditOp,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import {
  duplicateEntryOps,
  duplicatePageOps,
  elsewhere,
  entryOf,
  firstTarget,
  freeSlug,
  moveEntryOps,
  removeElementOps,
  swapCtaOps,
  unlinkOps,
} from './doc-ops';
import { readPath, textFieldsOf } from './model';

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

  it('of a form are copied under a name that no other field has', () => {
    const { doc, pageId, id } = withSection('contact_form');
    const fields = () => list(sectionOf(now, id), 'fields') as { id: string; name: string }[];
    let now = doc;
    const [first, ...others] = fields();
    // Twice, because the second copy must not take the name of the first
    for (let i = 0; i < 2; i++) {
      const path = `props.fields[${first!.id}].label`;
      now = run(now, duplicateEntryOps(now, sectionOf(now, id), pageId, path)!.ops);
    }
    expect(fields()).toHaveLength(others.length + 3);
    expect(new Set(fields().map((f) => f.name)).size).toBe(others.length + 3);
    // What the site has collected so far stays with the original
    expect(fields()[0]).toEqual(first);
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

describe('a copy of a page', () => {
  const site = (slug: string, lang?: 'en') => {
    const page = createPage({ title: '長'.repeat(200), slug, kind: 'custom', lang: 'ja' });
    const doc = applyOps(createStarterDocument({ name: 'Test' }), [
      { op: 'add_page', page },
      ...(lang ? [{ op: 'update_meta', changes: { languages: [{ lang, publish: false }] } }] : []),
    ]).document;
    return { doc, id: page.id };
  };

  it('gets an address the document accepts, however long the first one is', () => {
    // Cut anywhere, it must not end in the middle of a separator
    for (const slug of [
      `${'a'.repeat(69)}-${'b'.repeat(10)}`,
      `${'a'.repeat(68)}/${'b'.repeat(11)}`,
    ]) {
      const { doc, id } = site(slug);
      const next = run(run(doc, duplicatePageOps(doc, id, (n) => `${n}のコピー`)!.ops), [
        { op: 'update_page', pageId: id, changes: { title: 'x' } },
      ]);
      const again = run(next, duplicatePageOps(next, id, (n) => n)!.ops);
      expect(new Set(again.pages.map((p) => p.slug)).size).toBe(4);
    }
  });

  it('or a new page never gets the address of a language', () => {
    const { doc } = site('about', 'en');
    expect(freeSlug(doc, 'en')).toBe('en-2');
    expect(freeSlug(doc, 'ko')).toBe('ko');
    expect(freeSlug(doc, 'about')).toBe('about-2');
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

describe('a new link', () => {
  it('leads to another page wherever there is one, best to the one for enquiries', () => {
    const doc = createStarterDocument({ name: 'Test' });
    const home = doc.pages[0]!;
    expect(elsewhere(doc, home)).toBe(home.id);
    const about = createPage({ title: 'About', slug: 'about', kind: 'about', lang: 'ja' });
    const contact = createPage({ title: 'Contact', slug: 'contact', kind: 'contact', lang: 'ja' });
    doc.pages.push(about, contact);
    expect([home, about, contact].map((p) => elsewhere(doc, p))).toEqual([
      about.id,
      home.id,
      home.id,
    ]);
    const goal = (p: SiteDocument['pages'][number]) => firstTarget(doc, p);
    expect(goal(home)).toEqual({ type: 'page', pageId: contact.id });
    expect(goal(contact)).not.toEqual({ type: 'page', pageId: contact.id });
  });
});

describe('links to something that is deleted', () => {
  const toPage = (pageId: string): Cta['action'] => ({ type: 'page', pageId });
  const button = (action: Cta['action']): Cta => ({ label: 'Go', action });
  const link = { type: 'url', href: 'https://kiln.example' } as const;

  /** A start page on which everything that can lead somewhere leads to `products`, or to its only section. */
  function linked() {
    const start = createStarterDocument({ name: 'Test' });
    const home = start.pages[0]!;
    const text = createSection('text');
    const products = {
      ...createPage({ title: 'Products', slug: 'products', kind: 'product', lang: 'ja' }),
      sections: [text],
    };
    const contact = {
      ...createPage({ title: 'Contact', slug: 'contact', kind: 'contact', lang: 'ja' }),
      sections: [createSection('contact_form')],
    };
    const to = toPage(products.id);
    const inside = { type: 'section', sectionId: text.id } as const;
    const section = (type: BasicSectionType, props: object) => {
      const s = createSection(type);
      return { ...s, props: { ...s.props, ...props } } as Section;
    };
    home.sections = [
      section('hero', { primaryCta: button(to), secondaryCta: button(link) }),
      section('cta', { primary: button(to), secondary: button(inside) }),
      section('cases', {
        items: [
          { id: 'itm_aaaaaa01', title: 'One', summary: '', pageId: products.id },
          { id: 'itm_aaaaaa02', title: 'Two', summary: '', pageId: contact.id },
          { id: 'itm_aaaaaa03', title: 'Three', summary: '' },
        ],
      }),
      {
        id: 'sec_extension01',
        type: 'extension_block',
        props: {
          extensionId: 'kiln.calendar',
          blockId: 'week',
          name: 'Calendar',
          fallback: { text: '', link: button(to) },
        },
      },
    ];
    home.scene = {
      ...createScene('spatial_exhibit', 'Test', 'ja'),
      hotspots: [
        { id: 'itm_spot0001', label: 'One', position: [0, 0, 0], target: inside },
        { id: 'itm_spot0002', label: 'Two', position: [0, 1, 0], target: toPage(contact.id) },
        { id: 'itm_spot0003', label: 'Three', position: [0, 2, 0] },
      ],
    };
    const doc = { ...start, pages: [home, products, contact] };
    return { doc: run(doc, [{ op: 'move_page', pageId: home.id, toIndex: 0 }]), products, contact };
  }
  const gone = (doc: SiteDocument, pageId: string) => {
    const links = unlinkOps(doc, pageId);
    const { document, inverse } = applyOps(doc, [...links.ops, { op: 'remove_page', pageId }]);
    expect(run(document, inverse)).toEqual(doc);
    const [hero, cta, cases, extension] = document.pages[0]!.sections;
    return { links, home: document.pages[0]!, hero, cta, cases, extension };
  };

  it('take their buttons along, and leave hotspots and cases without a link', () => {
    const { doc, products, contact } = linked();
    const r = gone(doc, products.id);
    expect(readPath(r.hero, 'props.primaryCta')).toBeUndefined();
    expect(readPath(r.hero, 'props.secondaryCta')).toEqual(button(link));
    expect(readPath(r.extension, 'props.fallback')).toEqual({ text: '' });
    // A call to action cannot be without its main button, so that one leads to the enquiries
    expect(readPath(r.cta, 'props.primary')).toEqual(button(toPage(contact.id)));
    expect(readPath(r.cta, 'props.secondary')).toBeUndefined();
    expect(list(r.cases!, 'items')).toEqual([
      { id: 'itm_aaaaaa01', title: 'One', summary: '' },
      { id: 'itm_aaaaaa02', title: 'Two', summary: '', pageId: contact.id },
      { id: 'itm_aaaaaa03', title: 'Three', summary: '' },
    ]);
    expect(r.home.scene!.hotspots!.map((h) => h.target)).toEqual([
      undefined,
      toPage(contact.id),
      undefined,
    ]);
    expect(r.links).toMatchObject({
      buttons: 3,
      cases: 1,
      hotspots: 1,
      moved: [toPage(contact.id)],
    });
  });

  it('count for a section as well, wherever they are', () => {
    const { doc, products } = linked();
    const sectionId = products.sections[0]!.id;
    const links = unlinkOps(doc, sectionId);
    const { document } = applyOps(doc, [
      ...links.ops,
      { op: 'remove_section', pageId: products.id, sectionId },
    ]);
    expect(links).toMatchObject({ buttons: 1, cases: 0, hotspots: 1, moved: [] });
    // What leads to the page itself stays
    expect(readPath(document.pages[0]!.sections[0], 'props.primaryCta')).toEqual(
      button(toPage(products.id)),
    );
  });

  it('lead to a form on the page, or else to the start page, once there is no page for enquiries', () => {
    const { doc, products, contact } = linked();
    const home = doc.pages[0]!;
    const without = run(doc, [
      ...unlinkOps(doc, contact.id).ops,
      { op: 'remove_page', pageId: contact.id },
    ]);
    expect(gone(without, products.id).links.moved).toEqual([toPage(home.id)]);
    const form = createSection('contact_form');
    const own = run(without, [{ op: 'add_section', pageId: home.id, section: form }]);
    expect(gone(own, products.id).links.moved).toEqual([{ type: 'section', sectionId: form.id }]);
  });

  it('are nothing to do where nothing leads there', () => {
    const { doc } = linked();
    const { ops } = unlinkOps(doc, doc.pages[0]!.sections[2]!.id);
    expect(ops).toEqual([]);
  });
});
