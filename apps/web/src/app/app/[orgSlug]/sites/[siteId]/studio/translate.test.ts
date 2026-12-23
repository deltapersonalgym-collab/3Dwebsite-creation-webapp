import {
  applyOps,
  createExtensionBlockSection,
  createPage,
  createScene,
  createSection,
  createStarterDocument,
  localizeDocument,
  newId,
  SCENE_OVERRIDE_PATHS,
  sourceHash,
  translationStates,
  validateDocument,
  type BasicSectionType,
  type EditOp,
  type Section,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { duplicatePageOps, duplicateSectionOps, menuEntryOps, swapCtaOps } from './doc-ops';
import { fieldChanges, readPath, textFieldsOf } from './model';
import { cameraChanges, sceneAs } from './scene-ops';
import { ownPart, ownSettings, routeEdit } from './translate';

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
  return { kind: r.kind, doc: r.ops.length ? applyOps(doc, r.ops).document : doc };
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

  describe('while changes to the 3D are for one language', () => {
    const one = (doc: SiteDocument, changes: Record<string, unknown>, unset?: string[]) =>
      routeEdit(
        doc,
        'en',
        [{ op: 'update_scene', pageId: doc.pages[0]!.id, changes, ...(unset ? { unset } : {}) }],
        'lang',
      );
    const sceneIn = (doc: SiteDocument, lang: SiteLang) =>
      localizeDocument(doc, lang).pages[0]!.scene!;

    it.each(SCENE_OVERRIDE_PATHS)('it can have %s to itself, and give it back', (path) => {
      const { doc, pageId } = site();
      const [group, key] = path.split('.') as [string, string];
      const shared = readPath(doc.pages[0]!.scene, path);
      const value =
        typeof shared === 'number'
          ? shared + 1
          : typeof shared === 'boolean'
            ? !shared
            : path === 'lighting.preset'
              ? 'noir'
              : '#123456';
      const next = run(
        doc,
        [{ op: 'update_scene', pageId, changes: { [group]: { [key]: value } } }],
        'lang',
      );
      expect(next.kind).toBe('translation');
      expect(readPath(sceneIn(next.doc, 'en'), path)).toBe(value);
      expect(next.doc.pages).toEqual(doc.pages);
      expect(ownSettings(next.doc, 'en', pageId)).toEqual([`scene:${pageId}.${path}`]);
      // Moved back by hand, the language follows the others again
      const back = run(
        next.doc,
        [{ op: 'update_scene', pageId, changes: { [group]: { [key]: shared } } }],
        'lang',
      );
      expect(ownSettings(back.doc, 'en', pageId)).toEqual([]);
    });

    it.each([
      ['a direction', { camera: { azimuth: 90 } }],
      ['a place of the picture', { camera: { shift: [10, 0] } }],
      ['the camera of phones', { mobile: { distance: 4 } }],
      ['the angle of the light', { lighting: { angle: 30 } }],
      ['the place on the page', { display: { desktop: 'banner' } }],
      ['the ground', { stage: { floor: 'matte' } }],
      ['a mix of both', { camera: { azimuth: 90, distance: 4 } }],
    ])('says that %s is the same in all of them', (_name, changes) => {
      expect(one(site().doc, changes)).toMatchObject({ kind: 'invalid', shared: true });
    });
    it('says the same about a setting that is taken away', () => {
      expect(one(site().doc, {}, ['stage.level'])).toMatchObject({ kind: 'invalid', shared: true });
    });

    it('moves an object in every language, because objects are the same in all of them', () => {
      const { doc, pageId } = site();
      const cube = {
        id: newId('object'),
        source: { kind: 'catalog' as const, key: 'box' as const },
        position: [0, 0, 0] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      };
      const start = applyOps(doc, [
        { op: 'update_scene', pageId, changes: { objects: [cube] } },
      ]).document;
      const next = run(
        start,
        [
          {
            op: 'update_scene',
            pageId,
            changes: { objects: [{ ...cube, position: [1, 0, 0] }] },
          },
        ],
        'lang',
      );
      expect(next.kind).toBe('base');
      for (const lang of ['ja', 'en'] as const)
        expect(sceneIn(next.doc, lang).objects![0]!.position).toEqual([1, 0, 0]);
    });

    it('keeps the words of the 3D in this language', () => {
      const { doc, pageId } = site();
      const next = run(
        doc,
        [{ op: 'update_scene', pageId, changes: { alt: 'A lamp that turns' } }],
        'lang',
      );
      expect(next.kind).toBe('translation');
      expect(sceneIn(next.doc, 'en').alt).toBe('A lamp that turns');
      expect(sceneIn(next.doc, 'ja').alt).toBe(doc.pages[0]!.scene!.alt);
    });
  });
});

describe('edits of the source together with its translations', () => {
  it('puts a page into the menu under the title of each language', () => {
    const { doc, pageId } = site();
    const about = createPage({ title: '会社', slug: 'about', kind: 'about' });
    const title = (v: string, h: string) => ({ v, s: 'approved' as const, h: sourceHash(h) });
    const with2 = applyOps(doc, [
      { op: 'add_page', page: about },
      {
        op: 'set_translations',
        lang: 'en',
        entries: { [`page:${about.id}.title`]: title('Company', '会社') },
      },
    ]).document;
    const next = applyOps(with2, menuEntryOps(with2, about.id)!).document;
    const menu = (lang: SiteLang) =>
      localizeDocument(next, lang).navigation.items.map((n) => n.label);
    expect(menu('ja')).toEqual([...doc.navigation.items.map((n) => n.label), '会社']);
    expect(menu('en').at(-1)).toBe('Company');
    expect(translationStates(next, 'en').find((x) => x.source === '会社')?.state).toBe('approved');
    // Without a translated title the entry waits for one, like any other new text
    const plain = applyOps(doc, menuEntryOps(doc, pageId)!).document;
    expect(plain.navigation.items.at(-1)!.label).toBe(doc.pages[0]!.title);
    expect(plain.translations).toEqual(doc.translations);
    expect(menuEntryOps(doc, 'pg_nowhere001')).toBeNull();
  });

  it('makes another kind of 3D without touching the words and settings of any language', () => {
    const { doc, pageId } = site();
    const scene = {
      ...createScene('scroll_explainer', '製品', 'ja'),
      hotspots: [{ id: newId('item'), label: '見どころ', position: [0, 0, 0] as [0, 0, 0] }],
    };
    const words = {
      [`scene:${pageId}.alt`]: 'The product in 3D',
      [`scene:${pageId}.steps[${scene.steps![0]!.id}].caption`]: 'Overview',
      [`scene:${pageId}.hotspots[${scene.hotspots[0]!.id}].label`]: 'Highlight',
      [`scene:${pageId}.camera.fov`]: 52,
    };
    const start = applyOps(doc, [
      { op: 'set_scene', pageId, scene },
      {
        op: 'set_translations',
        lang: 'en',
        entries: Object.fromEntries(
          Object.entries(words).map(([k, v]) => [
            k,
            { v, s: 'approved' as const, h: sourceHash('') },
          ]),
        ),
      },
    ]).document;
    for (const preset of ['product_turntable', 'spatial_exhibit', 'scroll_explainer'] as const) {
      const next = applyOps(start, [
        { op: 'set_scene', pageId, scene: sceneAs(start, pageId, preset) },
      ]).document;
      const now = next.pages[0]!.scene!;
      expect(now.preset).toBe(preset);
      expect(now.alt).toBe(scene.alt);
      expect(now.steps).toEqual(scene.steps);
      expect(now.hotspots).toEqual(scene.hotspots);
      expect(now.camera).toEqual(scene.camera);
      expect(next.translations).toEqual(start.translations);
      expect(validateDocument(next)).toMatchObject({ ok: true });
    }
    // What the new kind needs is written in the language of the site
    const bare = sceneAs(doc, pageId, 'scroll_explainer')!;
    expect(bare.steps!.map((x) => x.caption)).toEqual(
      createScene('scroll_explainer', '製品', 'ja').steps!.map((x) => x.caption),
    );
    expect(
      sceneAs(
        applyOps(doc, [{ op: 'set_scene', pageId, scene: null }]).document,
        pageId,
        'spatial_exhibit',
      ),
    ).toBeNull();
  });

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

/* ---- the words of one language ---- */

const image = { assetId: '00000000-0000-4000-8000-000000000001' };
const button = { label: 'x', action: { type: 'tel' as const, number: '03-0000-0000' } };
/** Every kind of section with every text it can have. */
const PROPS: Record<BasicSectionType, Record<string, unknown>> = {
  hero: {
    eyebrow: 'x',
    subheading: 'x',
    primaryCta: button,
    secondaryCta: button,
    overlays: [{ id: newId('item'), text: 'x', tone: 'note', box: { x: 10, y: 10, w: 30 } }],
  },
  text: { heading: 'x', body: 'x' },
  features: {
    heading: 'x',
    items: [
      { id: newId('item'), title: 'x', body: 'x' },
      { id: newId('item'), title: 'x', body: 'x' },
    ],
  },
  specs: { heading: 'x', rows: [{ id: newId('item'), label: 'x', value: 'x' }], note: 'x' },
  gallery: {
    heading: 'x',
    images: [
      { id: newId('item'), asset: image, alt: 'x', caption: 'x' },
      { id: newId('item'), asset: image, alt: 'x', caption: 'x' },
    ],
  },
  cases: { heading: 'x', items: [{ id: newId('item'), title: 'x', summary: 'x' }] },
  cta: { heading: 'x', body: 'x', secondary: button },
  contact_form: { heading: 'x', body: 'x' },
  faq: { heading: 'x', items: [{ id: newId('item'), question: 'x', answer: 'x' }] },
};
const SECTIONS: Section[] = [
  ...(Object.keys(PROPS) as BasicSectionType[]).map((type) => {
    const section = createSection(type, 'ja');
    Object.assign(section.props, structuredClone(PROPS[type]));
    return section;
  }),
  createExtensionBlockSection({ extensionId: 'jp.example.map', blockId: 'map', name: 'x' }),
];
const PAGE = createPage({ title: 'x', slug: 'all', kind: 'custom' });

/** A page with every kind of section. Each text says where it stands and in which language. */
function everything() {
  const start = createStarterDocument({ name: '青葉製作所' });
  const page = {
    ...PAGE,
    description: 'x',
    seo: { title: 'x', description: 'x' },
    sections: structuredClone(SECTIONS),
  };
  for (const section of page.sections)
    for (const f of textFieldsOf(section)) write(section, f.path, `ja ${f.path}`);
  const texts = (lang: SiteLang) =>
    Object.fromEntries(
      page.sections.flatMap((section) =>
        textFieldsOf(section).map((f) => [
          `section:${section.id}.${f.path}`,
          { v: `${lang} ${f.path}`, s: 'approved' as const, h: sourceHash(`ja ${f.path}`) },
        ]),
      ),
    );
  const doc = applyOps(start, [
    {
      op: 'update_meta',
      changes: { languages: (['en', 'ko'] as const).map((lang) => ({ lang, publish: true })) },
    },
    { op: 'add_page', page },
    ...(['en', 'ko'] as const).map((lang) => ({
      op: 'set_translations' as const,
      lang,
      entries: {
        ...texts(lang),
        ...Object.fromEntries(
          ['description', 'seo.title', 'seo.description'].map((k) => [
            `page:${page.id}.${k}`,
            { v: `${lang} ${k}`, s: 'approved' as const, h: sourceHash('x') },
          ]),
        ),
      },
    })),
  ]).document;
  expect(validateDocument(doc)).toMatchObject({ ok: true });
  return doc;
}
function write(section: Section, path: string, value: string) {
  const { changes } = fieldChanges(section, path, value);
  const merge = (to: Record<string, unknown>, from: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(from))
      if (v && typeof v === 'object' && !Array.isArray(v))
        merge((to[k] ??= {}) as Record<string, unknown>, v as Record<string, unknown>);
      else to[k] = v;
  };
  merge(section as unknown as Record<string, unknown>, changes);
}
const pageOf = (doc: SiteDocument) => doc.pages.find((p) => p.id === PAGE.id)!;
const sectionOf = (doc: SiteDocument, id: string) => pageOf(doc).sections.find((s) => s.id === id)!;

/** What is there in a language, without the difference between an empty text and none. */
const seen = (doc: SiteDocument, lang: SiteLang) => {
  const tidy = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(tidy);
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(
      Object.entries(v)
        .map(([k, x]) => [k, tidy(x)] as const)
        .filter(([, x]) => x !== '' && x !== undefined && JSON.stringify(x) !== '{}'),
    );
  };
  const { translations: _own, ...rest } = localizeDocument(doc, lang);
  return tidy(rest);
};
/** Writes a text the way the canvas and the inspector do: from what is on screen. */
const writeEn = (doc: SiteDocument, sectionId: string, path: string, text: string | undefined) => {
  const { changes, unset } = fieldChanges(
    sectionOf(localizeDocument(doc, 'en'), sectionId),
    path,
    text,
  );
  return run(doc, [
    { op: 'update_section', pageId: PAGE.id, sectionId, changes, ...(unset ? { unset } : {}) },
  ]);
};
const FIELDS = SECTIONS.flatMap((section) =>
  textFieldsOf(section).map((f) => ({
    name: `${section.type} ${f.path.replace(/\[[^\]]+\]/g, '[]')}`,
    sectionId: section.id,
    path: f.path,
    required: f.required,
  })),
);
const OPTIONAL = FIELDS.filter((f) => !f.required);

describe('words written on a translated page', () => {
  it('covers every kind of section', () => {
    expect(new Set(FIELDS.map((f) => f.name.split(' ')[0])).size).toBe(SECTIONS.length);
    expect(OPTIONAL.length).toBeGreaterThan(20);
  });

  it.each(FIELDS)('change nothing but this language: $name', ({ sectionId, path }) => {
    const doc = everything();
    const next = writeEn(doc, sectionId, path, 'Words of its own');
    expect(next.kind).toBe('translation');
    expect(readPath(sectionOf(localizeDocument(next.doc, 'en'), sectionId), path)).toBe(
      'Words of its own',
    );
    for (const lang of ['ja', 'ko'] as const)
      expect(seen(next.doc, lang), lang).toEqual(seen(doc, lang));
  });

  it.each(OPTIONAL)('can be left out in this language only: $name', ({ sectionId, path }) => {
    const doc = everything();
    const next = writeEn(doc, sectionId, path, undefined);
    expect(next.kind).toBe('translation');
    expect(readPath(sectionOf(localizeDocument(next.doc, 'en'), sectionId), path) || '').toBe('');
    for (const lang of ['ja', 'ko'] as const)
      expect(seen(next.doc, lang), lang).toEqual(seen(doc, lang));
    // And come back
    const again = writeEn(next.doc, sectionId, path, 'Back again');
    expect(readPath(sectionOf(localizeDocument(again.doc, 'en'), sectionId), path)).toBe(
      'Back again',
    );
    expect(seen(again.doc, 'ja')).toEqual(seen(doc, 'ja'));
  });

  it.each(OPTIONAL)('can stand where the source has none: $name', ({ sectionId, path }) => {
    // The source loses the text first, the way it is emptied in its own language
    const full = everything();
    const { changes, unset } = fieldChanges(sectionOf(full, sectionId), path, undefined);
    const doc = applyOps(full, [
      { op: 'update_section', pageId: PAGE.id, sectionId, changes, ...(unset ? { unset } : {}) },
      // Korean keeps what it had. Whether it shows depends on the element, and that must not change
      { op: 'set_translations', lang: 'en', entries: { [`section:${sectionId}.${path}`]: null } },
    ]).document;
    const next = writeEn(doc, sectionId, path, 'Only here');
    expect(next.kind).toBe('translation');
    expect(readPath(sectionOf(localizeDocument(next.doc, 'en'), sectionId), path)).toBe(
      'Only here',
    );
    for (const lang of ['ja', 'ko'] as const)
      expect(seen(next.doc, lang), lang).toEqual(seen(doc, lang));
    expect(validateDocument(next.doc)).toMatchObject({ ok: true });
    // Emptied again, nothing of it is left
    const gone = writeEn(next.doc, sectionId, path, undefined);
    for (const lang of ['ja', 'en', 'ko'] as const)
      expect(seen(gone.doc, lang), lang).toEqual(seen(doc, lang));
    expect(gone.doc.translations?.en?.[`section:${sectionId}.${path}`]).toBeUndefined();
  });

  it.each(['title', 'description'] as const)(
    'for search engines belong to this language only: %s',
    (key) => {
      const doc = everything();
      const change = (d: SiteDocument, v: string | null) =>
        run(d, [
          {
            op: 'update_page',
            pageId: PAGE.id,
            changes: v === null ? {} : { seo: { [key]: v } },
            ...(v === null ? { unset: [`seo.${key}`] } : {}),
          },
        ]);
      const at = (d: SiteDocument, lang: SiteLang) =>
        pageOf(localizeDocument(d, lang)).seo?.[key] ?? '';
      const without = change(doc, null);
      expect(at(without.doc, 'en')).toBe('');
      expect([at(without.doc, 'ja'), at(without.doc, 'ko')]).toEqual(['x', `ko seo.${key}`]);
      // A page that has no settings of its own yet
      const bare = applyOps(doc, [
        { op: 'update_page', pageId: PAGE.id, changes: {}, unset: ['seo'] },
      ]).document;
      const own = change(bare, 'For search');
      expect(own.kind).toBe('translation');
      expect([at(own.doc, 'ja'), at(own.doc, 'en'), at(own.doc, 'ko')]).toEqual([
        '',
        'For search',
        '',
      ]);
      expect(seen(change(own.doc, null).doc, 'en')).toEqual(seen(bare, 'en'));
    },
  );

  it('go to this language while a button is taken away from all', () => {
    const doc = everything();
    const { sectionId } = FIELDS.find((f) => f.name === 'hero props.eyebrow')!;
    const next = run(doc, [
      {
        op: 'update_section',
        pageId: PAGE.id,
        sectionId,
        changes: { props: { heading: 'New heading' } },
        unset: ['props.secondaryCta', 'props.eyebrow'],
      },
    ]);
    expect(next.kind).toBe('both');
    const props = (lang: SiteLang) =>
      (sectionOf(localizeDocument(next.doc, lang), sectionId) as Extract<Section, { type: 'hero' }>)
        .props;
    expect(props('ja')).toMatchObject({ eyebrow: 'ja props.eyebrow', heading: 'ja props.heading' });
    expect(props('en').heading).toBe('New heading');
    expect(props('en').eyebrow || '').toBe('');
    expect([props('ja').secondaryCta, props('en').secondaryCta]).toEqual([undefined, undefined]);
  });

  it('say nothing when nothing changes', () => {
    const doc = everything();
    const { sectionId } = FIELDS[0]!;
    expect(
      routeEdit(doc, 'en', [
        {
          op: 'update_section',
          pageId: PAGE.id,
          sectionId,
          changes: { props: { heading: 'en props.heading' } },
        },
      ]),
    ).toEqual({ kind: 'translation', ops: [] });
  });
});

describe('the camera that one language can have to itself', () => {
  const { doc } = site();
  const scene = doc.pages[0]!.scene!;
  const orbit = { azimuth: 40, elevation: 20, distance: 5, shift: [5, 5] as [number, number] };
  it('is its height and its distance', () => {
    const own = ownPart(cameraChanges(scene, 'desktop', 0, orbit)) as { camera: object };
    expect(Object.keys(own.camera).sort()).toEqual(['distance', 'height']);
  });
  it('is nothing on a phone and in a story', () => {
    expect(ownPart(cameraChanges(scene, 'mobile', 0, orbit))).toEqual({});
    const story = createScene('scroll_explainer', '製品', 'ja');
    for (const device of ['desktop', 'mobile'] as const)
      expect(ownPart(cameraChanges(story, device, 1, orbit))).toEqual({});
  });
});
