import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyOps,
  createScene,
  createSection,
  createStarterDocument,
  localizeDocument,
  sourceHash,
  type EditOp,
  type Scene,
  type SceneObject,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { actionsFor, type Actions } from './actions';
import { readPath, type Selection } from './model';
import { EditorStore, type EditorApi } from './store';
import { routeEdit } from './translate';

/**
 * Typing, arrow keys and sliders are saved after a pause. Whatever is done in that pause must not take
 * them back, although it writes the whole list the typed word or the moved object is in.
 */

const box = (id: string, x: number): SceneObject => ({
  id,
  source: { kind: 'catalog', key: 'box' },
  position: [x, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
});

function site(): SiteDocument {
  const doc = createStarterDocument({ name: 'Test' });
  const page = doc.pages[0]!;
  const scene: Scene = {
    ...createScene('product_turntable', page.title, 'ja'),
    objects: [box('obj_aaaaaaaa01', 0), box('obj_bbbbbbbb01', 2)],
  };
  const features = createSection('features', 'ja');
  if (features.type !== 'features') throw new Error('unreachable');
  features.props.items = [
    { id: 'itm_first00001', title: 'first', body: '' },
    { id: 'itm_second0001', title: 'second', body: '' },
  ];
  const gallery = createSection('gallery', 'ja');
  if (gallery.type !== 'gallery') throw new Error('unreachable');
  gallery.props.images = [
    { id: 'itm_aaaaaaaa01', asset: { assetId: crypto.randomUUID() }, alt: 'one', caption: 'old' },
  ];
  return applyOps(doc, [
    { op: 'set_scene', pageId: page.id, scene },
    { op: 'add_section', pageId: page.id, section: features, index: 1 },
    { op: 'add_section', pageId: page.id, section: gallery, index: 2 },
  ]).document;
}

const doc0 = site();
const page0 = doc0.pages[0]!;
const sectionOf = (doc: SiteDocument, type: string) =>
  doc.pages[0]!.sections.find((s) => s.type === type)!;
const objectOf = (doc: SiteDocument, id: string) =>
  doc.pages[0]!.scene!.objects!.find((o) => o.id === id)!;

let store: EditorStore;
let act: Actions;
let selection: Selection;
let said: string[];

/** The actions as the studio has them while it shows `lang`. */
const actionsIn = (lang: SiteLang): Actions =>
  actionsFor(
    {
      store,
      pageId: page0.id,
      openPage: () => {},
      get selection() {
        return selection;
      },
      select: (next) => void (selection = next),
      insertAt: null,
      setInsertAt: () => {},
      lang,
      translating: lang !== 'ja',
      commit: (ops, summary) => {
        const r = routeEdit(store.latest(), lang, ops);
        return r.kind !== 'invalid' && store.commit(r.ops, summary);
      },
      commitSource: (ops, summary) => store.commit(ops, summary),
      say: (n) => void said.push(n.text),
      canvas: { current: null },
      engine: { current: null },
      device: 'desktop',
      step: 0,
    },
    ((key: string) => key) as never,
    { section: () => 'section' },
  );

beforeEach(() => {
  // Nothing has to reach a server here: what counts is the document on the screen
  const never = () => new Promise<never>(() => {});
  const api: EditorApi = {
    edit: never,
    undo: never,
    restore: never,
    draft: never,
    revisions: never,
    document: never,
  };
  store = new EditorStore(api, {
    site: { id: 's', name: 's' },
    revision: { id: 'r', number: 1 },
    document: doc0,
    migratedFrom: null,
  });
  selection = null;
  vi.stubGlobal('requestAnimationFrame', () => 0);
  said = [];
  act = actionsIn('ja');
});

const nudge = () =>
  store.type('object:obj_aaaaaaaa01:0', [
    {
      op: 'update_scene',
      pageId: page0.id,
      changes: {
        objects: page0.scene!.objects!.map((o) =>
          o.id === 'obj_aaaaaaaa01' ? { ...o, position: [0.25, 0, 0] } : o,
        ),
      },
    } as EditOp,
  ]);

const features = sectionOf(doc0, 'features');
const items = (features.props as { items: { id: string; title: string }[] }).items;
const typeTitle = () =>
  store.type(`${features.id}.title`, [
    {
      op: 'update_section',
      pageId: page0.id,
      sectionId: features.id,
      changes: { props: { items: items.map((x, i) => (i === 0 ? { ...x, title: 'typed' } : x)) } },
    } as EditOp,
  ]);
const titles = (doc: SiteDocument) =>
  (sectionOf(doc, 'features').props as { items: { title: string }[] }).items.map((x) => x.title);

const gallery = sectionOf(doc0, 'gallery');
const typeCaption = () =>
  store.type(`${gallery.id}.caption`, [
    {
      op: 'update_section',
      pageId: page0.id,
      sectionId: gallery.id,
      changes: {
        props: {
          images: (gallery.props as { images: object[] }).images.map((x) => ({
            ...x,
            caption: 'typed',
          })),
        },
      },
    } as EditOp,
  ]);

describe('what is done right after the arrow keys moved an object', () => {
  const cases: [string, () => unknown, (doc: SiteDocument) => void][] = [
    [
      'copying it',
      () => act.duplicateObject('obj_aaaaaaaa01'),
      (doc) => {
        expect(doc.pages[0]!.scene!.objects).toHaveLength(3);
        // The copy stands beside the place the original has now
        expect(doc.pages[0]!.scene!.objects![1]!.position[0]).toBeCloseTo(0.65);
      },
    ],
    [
      'hiding it',
      () => act.toggleObject('obj_aaaaaaaa01'),
      (doc) => expect(objectOf(doc, 'obj_aaaaaaaa01').hidden).toBe(true),
    ],
    [
      'hiding another one',
      () => act.toggleObject('obj_bbbbbbbb01'),
      (doc) => expect(objectOf(doc, 'obj_bbbbbbbb01').hidden).toBe(true),
    ],
    [
      'removing another one',
      () => act.removeObject('obj_bbbbbbbb01'),
      (doc) => expect(doc.pages[0]!.scene!.objects).toHaveLength(1),
    ],
    [
      'adding one',
      () => act.addObject({ kind: 'catalog', key: 'sphere' }),
      (doc) => expect(doc.pages[0]!.scene!.objects).toHaveLength(3),
    ],
    [
      'copying the page',
      () => act.duplicatePage(page0.id),
      (doc) =>
        expect(
          doc.pages.map((p) => p.scene?.objects?.map((o) => o.position[0])).filter(Boolean),
        ).toEqual([
          [0.25, 2],
          [0.25, 2],
        ]),
    ],
  ];
  it.each(cases)('%s keeps the new place', (_name, act1, check) => {
    expect(nudge()).toBe(true);
    act1();
    const { settled, doc } = store.get();
    expect(settled).toBe(doc);
    expect(objectOf(doc, 'obj_aaaaaaaa01').position[0]).toBe(0.25);
    check(doc);
  });
});

describe('what is done to a list while one of its texts is being typed', () => {
  const at = `props.items[${items[0]!.id}].title`;
  const cases: [string, () => unknown, string[]][] = [
    ['copying the entry', () => act.duplicateEntry(features.id, at), ['typed', 'typed']],
    ['moving the entry', () => act.moveEntry(features.id, at, 1), [items[1]!.title, 'typed']],
    [
      'moving another entry',
      () => act.moveEntry(features.id, `props.items[${items[1]!.id}].title`, -1),
      [items[1]!.title, 'typed'],
    ],
    ['copying the section', () => act.duplicateSection(features.id), ['typed', items[1]!.title]],
  ];
  it.each(cases)('%s keeps the word', (_name, act1, first) => {
    expect(typeTitle()).toBe(true);
    act1();
    const { settled, doc } = store.get();
    expect(settled).toBe(doc);
    expect(titles(doc).slice(0, 2)).toEqual(first);
    // A copy of the section has the word as well
    for (const s of doc.pages[0]!.sections.filter((x) => x.type === 'features'))
      expect((s.props as { items: { title: string }[] }).items.map((x) => x.title)).toContain(
        'typed',
      );
  });

  it('adding a picture keeps the caption of the one before', () => {
    expect(typeCaption()).toBe(true);
    act.addImages(gallery.id, [{ asset: { id: crypto.randomUUID(), name: 'two.png' } }]);
    const { images } = sectionOf(store.get().doc, 'gallery').props as {
      images: { caption?: string }[];
    };
    expect(images).toHaveLength(2);
    expect(images[0]!.caption).toBe('typed');
  });
});

it('undoing afterwards takes back one step at a time', async () => {
  nudge();
  act.toggleObject('obj_bbbbbbbb01');
  await store.undo();
  expect(objectOf(store.get().doc, 'obj_bbbbbbbb01').hidden).toBeUndefined();
  expect(objectOf(store.get().doc, 'obj_aaaaaaaa01').position[0]).toBe(0.25);
  await store.undo();
  expect(objectOf(store.get().doc, 'obj_aaaaaaaa01').position[0]).toBe(0);
});

describe('taking something away on a translated page', () => {
  const gallery = sectionOf(doc0, 'gallery');
  const caption = 'props.images[itm_aaaaaaaa01].caption';
  const textIn = (lang: SiteLang, sectionId: string, path: string) =>
    readPath(
      localizeDocument(store.get().doc, lang).pages[0]!.sections.find((x) => x.id === sectionId),
      path,
    );
  beforeEach(() => {
    store.commit([
      {
        op: 'update_meta',
        changes: { languages: (['en', 'ko'] as const).map((lang) => ({ lang, publish: true })) },
      },
      ...(['en', 'ko'] as const).map((lang) => ({
        op: 'set_translations' as const,
        lang,
        entries: {
          [`section:${gallery.id}.${caption}`]: {
            v: `${lang} caption`,
            s: 'approved' as const,
            h: sourceHash('old'),
          },
          [`section:${features.id}.props.items[itm_first00001].title`]: {
            v: `${lang} first`,
            s: 'approved' as const,
            h: sourceHash('first'),
          },
        },
      })),
    ]);
  });

  it('leaves words out of this language only', () => {
    actionsIn('en').removeElement(gallery.id, caption, 'Caption');
    expect(textIn('en', gallery.id, caption) || '').toBe('');
    expect(textIn('ja', gallery.id, caption)).toBe('old');
    expect(textIn('ko', gallery.id, caption)).toBe('ko caption');
    expect(textIn('en', gallery.id, 'props.images[itm_aaaaaaaa01].alt')).toBe('one');
    expect(said).toEqual(['canvas.removed']);
  });

  it('takes an entry out of every language, and says so', () => {
    actionsIn('en').removeElement(features.id, 'props.items[itm_first00001].title', 'Feature');
    for (const lang of ['ja', 'en', 'ko'] as const)
      expect(textIn(lang, features.id, 'props.items[itm_first00001].title'), lang).toBeUndefined();
    expect(textIn('ja', features.id, 'props.items[itm_second0001].title')).toBe('second');
    expect(said).toEqual(['canvas.removedEverywhere']);
    act.removeElement(features.id, 'props.heading', 'Heading');
    expect(said.at(-1)).toBe('canvas.removed');
  });
});
