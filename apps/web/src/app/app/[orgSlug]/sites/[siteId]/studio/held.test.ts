import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyOps,
  createSection,
  createStarterDocument,
  sourceHash,
  translationStates,
  type EditOp,
  type Section,
  type SiteLang,
  type TranslationEntry,
} from '@mirai/site-schema';
import { heldBack, placeOf, typeTranslation, unsaved } from './held';
import { EditorStore, type EditorApi } from './store';

const start = createStarterDocument({ name: 'Test' });
const home = start.pages[0]!;
const about = '小さな工房です。';
const form = createSection('contact_form') as Extract<Section, { type: 'contact_form' }>;
form.props.fields[0] = { ...form.props.fields[0]!, type: 'select', options: ['赤', '青'] };
/** A site in Japanese with an English and a Korean version. Nothing is translated yet. */
const site = applyOps(start, [
  { op: 'add_section', pageId: home.id, section: form },
  {
    op: 'update_meta',
    changes: { languages: ['en', 'ko'].map((lang) => ({ lang, publish: false })) },
  },
  { op: 'update_page', pageId: home.id, changes: { description: about } },
]).document;
const text = `page:${home.id}.description`;
const heading = `section:${form.id}.props.heading`;
const choices = `section:${form.id}.props.fields[${form.props.fields[0].id}].options`;

let store: EditorStore;
/** Every change that reached the server. */
let saved: EditOp[][];
beforeEach(() => {
  vi.useFakeTimers();
  saved = [];
  let document = site;
  const unused = () => Promise.reject(new Error('unused'));
  const api: EditorApi = {
    async edit({ ops }) {
      saved.push(ops);
      document = applyOps(document, ops).document;
      const number = saved.length + 1;
      return { revision: { id: `r${number}`, number }, document, changes: [], changed: true };
    },
    undo: unused,
    restore: unused,
    draft: unused,
    revisions: async () => [],
    document: unused,
  };
  store = new EditorStore(api, {
    site: { id: 's', name: 's' },
    revision: { id: 'r1', number: 1 },
    document,
    migratedFrom: null,
  });
});
afterEach(() => vi.useRealTimers());

const entry = (lang: SiteLang, key = text) => store.get().doc.translations?.[lang]?.[key];
const state = (lang: SiteLang, key: string) =>
  translationStates(store.get().doc, lang).find((x) => x.key === key)!;
/** Somebody comes to the field of a translation and types there, one text after the other. */
function field(lang: SiteLang, key = text) {
  const before = entry(lang, key);
  return (...texts: string[]) => {
    for (const v of texts) typeTranslation(store, lang, state(lang, key), v, before);
  };
}
const leave = async () => {
  store.finish();
  await vi.advanceTimersByTimeAsync(0);
};
/** Long enough for a pause in the typing to be saved. */
const pause = () => vi.advanceTimersByTimeAsync(1000);
const translate = (lang: SiteLang, key: string, e: TranslationEntry) =>
  store.commit([{ op: 'set_translations', lang, entries: { [key]: e } }]);
const long = 'We are a small workshop. '.repeat(14).trim();

describe('a translation that is typed', () => {
  it('belongs to the language it was typed for, and counts as approved', async () => {
    field('en')('A small', 'A small workshop. ');
    // Somebody chooses the next language and goes on there
    await leave();
    expect(entry('ko')).toBeUndefined();
    field('ko')('작은 공방입니다.');
    await leave();
    const h = sourceHash(about);
    expect(entry('en')).toEqual({ v: 'A small workshop.', s: 'approved', h });
    expect(entry('ko')).toEqual({ v: '작은 공방입니다.', s: 'approved', h });
    expect(saved).toHaveLength(2);
  });

  it('is a list where the text is one', async () => {
    field('en', choices)('Red\n\n Blue \n');
    await leave();
    expect(entry('en', choices)?.v).toEqual(['Red', 'Blue']);
  });

  it('is left out of the language when it is emptied', async () => {
    translate('en', text, { v: 'A workshop', s: 'draft', h: '' });
    field('en')('A', '');
    await leave();
    expect(entry('en')).toEqual({ v: '', s: 'approved', h: sourceHash(about) });
  });

  it('is nothing at all where nothing was before, also after a pause', async () => {
    const type = field('en');
    type('A');
    await pause();
    expect(entry('en')).toBeDefined();
    type('');
    await leave();
    expect(entry('en')).toBeUndefined();
  });

  it('changes nothing when it is typed back', async () => {
    const draft = { v: 'A workshop', s: 'draft', h: 'old' } as const;
    translate('en', text, draft);
    await leave();
    field('en')('A workshop!', 'A workshop');
    await leave();
    expect(entry('en')).toEqual(draft);
    expect(saved).toHaveLength(1);
  });
});

describe('a translation that is too long', () => {
  it('is held back with the reason, and what was there before stays', async () => {
    const old = { v: 'A workshop', s: 'approved', h: sourceHash(about) } as const;
    translate('en', text, old);
    const type = field('en');
    // A pause saves the beginning. Half a sentence must not stay behind
    type(long.slice(0, 285));
    await pause();
    expect(entry('en')?.v).toHaveLength(285);
    type(long);
    await leave();
    expect(entry('en')).toEqual(old);
    expect(store.held.get(placeOf('en', text))).toMatchObject({
      text: long,
      error: { fault: { fault: 'tooLong', max: 300, length: long.length } },
    });
    expect(heldBack(store)).toEqual([{ lang: 'en', key: text }]);
  });

  it('is saved as soon as it fits', async () => {
    field('en')(long, 'We are a small workshop.');
    expect(heldBack(store)).toEqual([]);
    await leave();
    expect(entry('en')?.v).toBe('We are a small workshop.');
  });

  it('is not missed once its field is empty', async () => {
    // A form cannot be without its heading
    translate('en', heading, { v: 'Write to us', s: 'approved', h: '' });
    field('en', heading)('x'.repeat(201), '');
    await leave();
    expect(heldBack(store)).toEqual([]);
    expect(entry('en', heading)?.v).toBe('Write to us');
  });

  it('is unsaved until somebody gives it up', async () => {
    expect(unsaved(store)).toBe(0);
    field('en')(long);
    field('ko')(long);
    await leave();
    expect(store.waiting).toBe(0);
    expect(unsaved(store)).toBe(2);
    store.discard();
    expect(unsaved(store)).toBe(0);
  });

  it('is not missed while its text or its language is gone', async () => {
    field('en')(long);
    store.commit([{ op: 'update_page', pageId: home.id, changes: {}, unset: ['description'] }]);
    expect(heldBack(store)).toEqual([]);
    await store.undo();
    expect(heldBack(store)).toHaveLength(1);
    store.commit([{ op: 'update_meta', changes: {}, unset: ['languages'] }]);
    expect(heldBack(store)).toEqual([]);
  });
});
