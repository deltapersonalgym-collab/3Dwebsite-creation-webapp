import {
  createSection,
  createStarterDocument,
  type EditOp,
  type SiteDocument,
} from '@mirai/site-schema';
import { describe, expect, it, vi } from 'vitest';
import { EditorStore, type EditorEvent } from '../store';
import {
  firstRevision,
  LocalEditor,
  Moved,
  type LocalRevision,
  type RevisionWords,
  type Shelf,
} from './local-editor';

const words: RevisionWords = {
  changes: (list) => list.map((c) => c.path).join(','),
  undo: (n) => `undo ${n}`,
  restore: (n) => `restore ${n}`,
  error: (code) => code,
};

function site(): SiteDocument {
  const doc = createStarterDocument({ name: 'Test' });
  const page = doc.pages[0]!;
  page.sections = (['hero', 'text', 'cta'] as const).map((type) => createSection(type));
  return doc;
}
const heading = (doc: SiteDocument, value: string, at = 0): EditOp[] => [
  {
    op: 'update_section',
    pageId: doc.pages[0]!.id,
    sectionId: doc.pages[0]!.sections[at]!.id,
    changes: { props: { heading: value } },
  },
];
const headingOf = (doc: SiteDocument, at = 0) =>
  (doc.pages[0]!.sections[at]!.props as { heading: string }).heading;

const start = (shelf?: Shelf) => new LocalEditor([firstRevision(site(), 'created')], words, shelf);

describe('editing without a server', () => {
  it('saves one revision per change, counted from the first', async () => {
    const api = start();
    const { document, revision } = api.start;
    expect(revision.number).toBe(1);
    const a = await api.edit({ baseRevisionId: revision.id, ops: heading(document, 'A') });
    expect(a).toMatchObject({ changed: true, revision: { number: 2 } });
    expect(headingOf(a.document)).toBe('A');
    const b = await api.edit({
      baseRevisionId: a.revision.id,
      ops: heading(document, 'B'),
      summary: 'Said B',
    });
    expect(b.revision.number).toBe(3);
    const list = await api.revisions();
    expect(list.map((r) => [r.number, r.source, r.summary])).toEqual([
      [3, 'manual', 'Said B'],
      [2, 'manual', 'props.heading'],
      [1, 'create', 'created'],
    ]);
    expect(list.map((r) => r.undoable)).toEqual([true, true, false]);
  });

  it('makes no revision when nothing changes', async () => {
    const api = start();
    const { document, revision } = api.start;
    const same = await api.edit({
      baseRevisionId: revision.id,
      ops: heading(document, headingOf(document)),
    });
    expect(same).toMatchObject({ changed: false, revision: { id: revision.id, number: 1 } });
    expect(await api.revisions()).toHaveLength(1);
  });

  it('refuses what the document does not allow and stays as it was', async () => {
    const api = start();
    const { document, revision } = api.start;
    const send = (ops: EditOp[]) => api.edit({ baseRevisionId: revision.id, ops });
    await expect(send(heading(document, 'x'.repeat(5000)))).rejects.toMatchObject({
      status: 400,
      code: 'edit_invalid',
    });
    await expect(
      send([{ op: 'remove_section', pageId: document.pages[0]!.id, sectionId: 'sec_missing00' }]),
    ).rejects.toMatchObject({ status: 409, code: 'edit_not_found' });
    await expect(send([{ op: 'unknown' } as unknown as EditOp])).rejects.toMatchObject({
      status: 400,
    });
    expect((await api.draft()).revision).toEqual(revision);
    expect(await api.revisions()).toHaveLength(1);
  });

  it('gives changes sent at the same time numbers of their own, and only one of them a place', async () => {
    const api = start();
    const { document, revision } = api.start;
    const [first, second] = await Promise.allSettled([
      api.edit({ baseRevisionId: revision.id, ops: heading(document, 'A') }),
      api.edit({ baseRevisionId: revision.id, ops: heading(document, 'B') }),
    ]);
    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({
      status: 'rejected',
      reason: { status: 409, code: 'revision_conflict' },
    });
    const { reason } = second as PromiseRejectedResult;
    expect(reason.details.overlappingTargets).toHaveLength(1);
    expect((await api.revisions()).map((r) => r.number)).toEqual([2, 1]);
  });

  it('takes one revision back and keeps what came later', async () => {
    const api = start();
    const { document, revision } = api.start;
    const a = await api.edit({ baseRevisionId: revision.id, ops: heading(document, 'A', 0) });
    const b = await api.edit({ baseRevisionId: a.revision.id, ops: heading(document, 'B', 1) });
    const back = await api.undo(a.revision.id, { baseRevisionId: b.revision.id });
    expect(back.revision.number).toBe(4);
    expect(headingOf(back.document, 0)).toBe(headingOf(document, 0));
    expect(headingOf(back.document, 1)).toBe('B');
    const list = await api.revisions();
    expect(list[0]).toMatchObject({
      source: 'undo',
      summary: 'undo 2',
      undoOfRevisionId: a.revision.id,
    });
    expect(list.find((r) => r.number === 2)?.undone).toBe(true);
    await expect(
      api.undo(a.revision.id, { baseRevisionId: back.revision.id }),
    ).rejects.toMatchObject({ code: 'already_undone' });
  });

  it('asks before an undo runs over a later change', async () => {
    const api = start();
    const { document, revision } = api.start;
    const a = await api.edit({ baseRevisionId: revision.id, ops: heading(document, 'A') });
    const b = await api.edit({ baseRevisionId: a.revision.id, ops: heading(document, 'B') });
    const at = { baseRevisionId: b.revision.id };
    await expect(api.undo(a.revision.id, at)).rejects.toMatchObject({ code: 'undo_conflict' });
    const forced = await api.undo(a.revision.id, { ...at, force: true });
    expect(headingOf(forced.document)).toBe(headingOf(document));
    await expect(
      api.undo(revision.id, { baseRevisionId: forced.revision.id }),
    ).rejects.toMatchObject({ code: 'not_undoable' });
  });

  it('restores an earlier state as a new revision and tells what each revision changed', async () => {
    const api = start();
    const { document, revision } = api.start;
    const a = await api.edit({ baseRevisionId: revision.id, ops: heading(document, 'A') });
    const b = await api.edit({ baseRevisionId: a.revision.id, ops: heading(document, 'B') });
    const r = await api.restore(revision.id, { baseRevisionId: b.revision.id });
    expect(r).toMatchObject({ changed: true, revision: { number: 4 } });
    expect(r.document).toEqual(document);
    expect((await api.changesOf(b.revision.id)).map((c) => c.path)).toEqual(['props.heading']);
    expect(await api.changesOf(revision.id)).toEqual([]);
    const again = await api.restore(revision.id, { baseRevisionId: r.revision.id });
    expect(again).toMatchObject({ changed: false, revision: { number: 4 } });
    await expect(api.restore('missing', { baseRevisionId: r.revision.id })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('says what a restored state has changed, to an undo that comes after it', async () => {
    const api = start();
    const { document, revision } = api.start;
    const a = await api.edit({ baseRevisionId: revision.id, ops: heading(document, 'A', 0) });
    const b = await api.edit({ baseRevisionId: a.revision.id, ops: heading(document, 'B', 1) });
    const r = await api.restore(a.revision.id, { baseRevisionId: b.revision.id });
    const at = { baseRevisionId: r.revision.id };
    // It has put back B, and left A alone
    const once = await api.undo(b.revision.id, at);
    expect(once).toMatchObject({ changed: false, document: r.document });
    const twice = await api.undo(a.revision.id, { baseRevisionId: once.revision.id });
    expect(headingOf(twice.document)).toBe(headingOf(document));
  });

  it('asks before an undo takes back what a restored state has brought', async () => {
    const api = start();
    const { document, revision } = api.start;
    const a = await api.edit({ baseRevisionId: revision.id, ops: heading(document, 'A') });
    const b = await api.edit({ baseRevisionId: a.revision.id, ops: heading(document, 'B') });
    const r = await api.restore(a.revision.id, { baseRevisionId: b.revision.id });
    await expect(api.undo(a.revision.id, { baseRevisionId: r.revision.id })).rejects.toMatchObject({
      code: 'undo_conflict',
    });
  });

  it('asks before an undo takes back an entry that has been translated since', async () => {
    const api = start();
    const { document, revision } = api.start;
    const more = { id: 'nav_more000001', label: 'More', pageId: document.pages[0]!.id };
    const languages = [{ lang: 'ko', publish: true }];
    const a = await api.edit({
      baseRevisionId: revision.id,
      ops: [{ op: 'update_meta', changes: { languages } }],
    });
    const b = await api.edit({
      baseRevisionId: a.revision.id,
      ops: [{ op: 'set_navigation', items: [...document.navigation.items, more] }],
    });
    const entries = { [`nav:${more.id}.label`]: { v: '더 보기', s: 'approved' as const, h: 'h' } };
    const c = await api.edit({
      baseRevisionId: b.revision.id,
      ops: [{ op: 'set_translations', lang: 'ko', entries }],
    });
    await expect(api.undo(b.revision.id, { baseRevisionId: c.revision.id })).rejects.toMatchObject({
      code: 'undo_conflict',
    });
  });

  it('gives an earlier state and the list before it, as the server does', async () => {
    const api = start();
    const { document, revision } = api.start;
    const a = await api.edit({ baseRevisionId: revision.id, ops: heading(document, 'A') });
    await api.edit({ baseRevisionId: a.revision.id, ops: heading(document, 'B') });
    expect((await api.revisions(3)).map((r) => r.number)).toEqual([2, 1]);
    expect(headingOf(await api.document(a.revision.id))).toBe('A');
    await expect(api.document('missing')).rejects.toMatchObject({ status: 404 });
  });

  it('keeps the newest revisions and goes on counting', async () => {
    const kept: LocalRevision[][] = [];
    const api = start({ add: async (log) => void kept.push(log), read: async () => null });
    const { document } = api.start;
    for (let i = 0; i < 70; i++)
      await api.edit({ baseRevisionId: api.head.id, ops: heading(document, `Take ${i}`) });
    const list = await api.revisions();
    expect(list).toHaveLength(30);
    expect(list[0]!.number).toBe(71);
    expect(new Set(list.map((r) => r.number)).size).toBe(30);
    // The beginning stays, however far away it is
    const [first] = kept.at(-1)!;
    expect(first!.number).toBe(1);
    expect(kept.at(-1)).toHaveLength(60);
  });
});

describe('two windows on the same work', () => {
  it('finds out that the other one was faster', async () => {
    const kept: LocalRevision[] = [];
    const shelf: Shelf = {
      add: async (log) => {
        const [on, revision] = log.slice(-2);
        if (kept.length && kept.at(-1)!.id !== on!.id) throw new Moved();
        if (!kept.length) kept.push(on!);
        kept.push(revision!);
      },
      read: async () => (kept.length ? [...kept] : null),
    };
    const first = firstRevision(site(), 'created');
    const here = new LocalEditor([first], words, shelf);
    const there = new LocalEditor([first], words, shelf);
    await here.edit({ baseRevisionId: first.id, ops: heading(first.document, 'Here') });
    const late = there.edit({ baseRevisionId: first.id, ops: heading(first.document, 'There') });
    await expect(late).rejects.toMatchObject({ status: 409, code: 'revision_conflict' });
    await expect(late).rejects.toHaveProperty('details.overlappingTargets.length', 1);
    // It has what the other one saved, and can go on from there
    const latest = await there.draft();
    expect(headingOf(latest.document)).toBe('Here');
    const on = await there.edit({
      baseRevisionId: latest.revision.id,
      ops: heading(first.document, 'There'),
    });
    expect(on.revision.number).toBe(3);
    expect(kept.map((r) => r.number)).toEqual([1, 2, 3]);
  });
});

describe('the editor of the studio on top of it', () => {
  const open = () => {
    const api = start();
    const events: EditorEvent[] = [];
    const store = new EditorStore(api, api.start);
    store.hear((e) => events.push(e));
    return { api, store, events, doc: api.start.document };
  };

  it('saves, undoes and redoes as with the server', async () => {
    const { api, store, events, doc } = open();
    expect(store.commit(heading(doc, 'A'))).toBe(true);
    expect(store.commit(heading(doc, 'B'))).toBe(true);
    expect(await store.flush()).toBe(true);
    expect(store.get()).toMatchObject({ save: 'saved', head: { number: 3 }, canUndo: true });
    await store.undo();
    await store.flush();
    expect(headingOf(store.get().doc)).toBe('A');
    await store.redo();
    await store.flush();
    expect(headingOf(store.get().doc)).toBe('B');
    expect(headingOf((await api.draft()).document)).toBe('B');
    expect(events).toEqual([]);
  });

  it('undoes what was done before a reload', async () => {
    const { api, store, doc } = open();
    store.commit(heading(doc, 'A'));
    await store.flush();
    const later = new EditorStore(api, api.start);
    await later.loadRevisions();
    expect(later.get().canUndo).toBe(true);
    await later.undo();
    expect(headingOf(later.get().doc)).toBe(headingOf(doc));
    expect(later.get().head.number).toBe(3);
  });

  it('restores from the history and takes that back too', async () => {
    const { store, doc } = open();
    const first = store.get().head;
    store.commit(heading(doc, 'A'));
    await store.flush();
    await store.restoreRevision(first);
    expect(headingOf(store.get().doc)).toBe(headingOf(doc));
    await store.undo();
    expect(headingOf(store.get().doc)).toBe('A');
  });

  it('says when a change is not possible, and changes nothing', async () => {
    const { store, events, doc } = open();
    expect(store.commit(heading(doc, 'x'.repeat(5000)))).toBe(false);
    expect(events).toEqual([expect.objectContaining({ type: 'invalid' })]);
    expect(store.get().doc).toEqual(doc);
    expect(store.waiting).toBe(0);
  });

  it('does not lose the last typed word when the page closes', () => {
    vi.useFakeTimers();
    const { api, store, doc } = open();
    store.type('heading', heading(doc, 'Typing'));
    store.finish();
    vi.useRealTimers();
    return vi.waitFor(() => expect(headingOf(api.head.document)).toBe('Typing'));
  });
});
