import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyOps,
  changedTargets,
  createScene,
  createSection,
  createStarterDocument,
  deepEqual,
  overlappingTargets,
  type EditOp,
  type SiteDocument,
  type Target,
} from '@mirai/site-schema';
import { ApiError } from '@/lib/api-client';
import type { DraftPayload, EditResponse, RevisionMeta } from '../studio-types';
import { share } from './share';
import { EditorStore, type EditorApi, type EditorEvent } from './store';

interface Rev extends RevisionMeta {
  document: SiteDocument;
  inverse: EditOp[];
  targets: Target[];
}

/** Behaves like server/services/sites.ts, without a database. */
class FakeServer implements EditorApi {
  revs: Rev[] = [];
  calls: string[] = [];
  /** Runs before the next calls: throw to lose the request. */
  before: (() => void)[] = [];
  /** Runs after the next calls have been carried out: throw to lose the answer. */
  after: (() => void)[] = [];

  constructor(document: SiteDocument) {
    this.add({ document, source: 'create' });
  }
  get head() {
    return this.revs.at(-1)!;
  }
  private add(r: Partial<Rev> & Pick<Rev, 'document' | 'source'>): Rev {
    const number = this.revs.length + 1;
    const rev: Rev = {
      id: `rev${number}`,
      number,
      summary: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      undoable: (r.inverse ?? []).length > 0,
      undone: false,
      undoOfRevisionId: null,
      restoredFromRevisionId: null,
      inverse: [],
      targets: [],
      ...r,
    };
    this.revs.push(rev);
    return rev;
  }
  private answer(rev: Rev, changed = true): EditResponse {
    return {
      revision: { id: rev.id, number: rev.number },
      document: structuredClone(rev.document),
      changes: [],
      changed,
    };
  }
  private async call<T>(name: string, work: () => T): Promise<T> {
    this.calls.push(name);
    await Promise.resolve();
    this.before.shift()?.();
    const r = work();
    this.after.shift()?.();
    return r;
  }
  private find(id: string) {
    return this.revs.find((r) => r.id === id)!;
  }
  /** The server knows only the one change it is sent, and says nothing about the place of an undo. */
  private base(id: string, ops?: EditOp[]) {
    if (id === this.head.id) return;
    const base = this.find(id);
    const later = this.revs.filter((r) => r.number > base.number).flatMap((r) => r.targets);
    const details = ops && {
      overlappingTargets: overlappingTargets(applyOps(base.document, ops).targets, later),
    };
    throw new ApiError(409, 'revision_conflict', 'conflict', details ?? null);
  }
  edit = (b: { baseRevisionId: string; ops: EditOp[]; summary?: string }) =>
    this.call(`edit ${b.summary ?? ''}`.trim(), () => {
      this.base(b.baseRevisionId, b.ops);
      const r = applyOps(this.head.document, b.ops);
      if (deepEqual(r.document, this.head.document)) return this.answer(this.head, false);
      return this.answer(
        this.add({
          document: r.document,
          source: 'manual',
          inverse: r.inverse,
          targets: r.targets,
        }),
      );
    });
  undo = (id: string, b: { baseRevisionId: string; force?: boolean }) =>
    this.call(`undo ${id}`, () => {
      this.base(b.baseRevisionId);
      const target = this.find(id);
      if (target.undone) throw new ApiError(409, 'already_undone', 'already undone', null);
      const later = this.revs.filter((r) => r.number > target.number).flatMap((r) => r.targets);
      const r = applyOps(this.head.document, target.inverse);
      const changes = changedTargets(this.head.document, r.document);
      if (!b.force && overlappingTargets(changes, later).length)
        throw new ApiError(409, 'undo_conflict', 'overlap', null);
      target.undone = true;
      return this.answer(
        this.add({
          document: r.document,
          source: 'undo',
          inverse: r.inverse,
          targets: r.targets,
          undoOfRevisionId: id,
        }),
      );
    });
  restore = (id: string, b: { baseRevisionId: string }) =>
    this.call(`restore ${id}`, () => {
      this.base(b.baseRevisionId);
      return this.answer(this.restored(id));
    });
  /** Goes back to an older revision, for the person at the store or for another one. */
  restored(id: string) {
    const { document } = this.find(id);
    return this.add({
      document,
      source: 'restore',
      restoredFromRevisionId: id,
      targets: changedTargets(this.head.document, document),
    });
  }
  draft = () =>
    this.call('draft', () => ({
      site: { id: 's', name: 's' },
      ...this.answer(this.head),
      migratedFrom: null,
    }));
  revisions = async (before = Infinity) => this.revs.filter((r) => r.number < before).reverse();
  document = (id: string) =>
    this.call(`document ${id}`, () => structuredClone(this.find(id).document));

  /** Another person saves something. */
  other(ops: EditOp[], source: RevisionMeta['source'] = 'manual') {
    const r = applyOps(this.head.document, ops);
    return this.add({ document: r.document, source, inverse: r.inverse, targets: r.targets });
  }
}

const start = () => createStarterDocument({ name: 'Test' });
const doc0 = start();
const home = doc0.pages[0]!;
const hero = home.sections[0]!;
const op = (props: Record<string, unknown>): EditOp[] => [
  { op: 'update_section', pageId: home.id, sectionId: hero.id, changes: { props } } as EditOp,
];
const heading = (d: SiteDocument) =>
  (d.pages[0]!.sections[0]!.props as { heading: string }).heading;
const sub = (d: SiteDocument) =>
  (d.pages[0]!.sections[0]!.props as { subheading?: string }).subheading;
/** What the question calls a text of the first section. */
const place = (field: string) => `section:${hero.id}#props.${field}`;
const lost = () => {
  throw new ApiError(0, 'network', 'offline', null);
};

/** What a page of the server hands to the studio. */
const draftOf = (rev: Rev): DraftPayload => ({
  site: { id: 's', name: 's' },
  revision: { id: rev.id, number: rev.number },
  document: structuredClone(rev.document),
  migratedFrom: null,
});
function open(server = new FakeServer(doc0)) {
  const events: EditorEvent[] = [];
  const store = new EditorStore(server, draftOf(server.head));
  store.hear((e) => events.push(e));
  return { server, store, events, types: () => events.map((e) => e.type) };
}
/** Lets everything that waits for an answer (not for a timer) finish. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('saving', { timeout: 2_000 }, () => {
  it('shows a change at once and saves it as one revision', async () => {
    const { server, store } = open();
    expect(store.commit(op({ heading: 'A' }), 'first')).toBe(true);
    expect(heading(store.get().doc)).toBe('A');
    expect(store.get().save).toBe('saving');
    expect(store.get().head.number).toBe(1);
    await settle();
    expect(store.get().save).toBe('saved');
    expect(store.get().head.number).toBe(2);
    expect(server.calls).toEqual(['edit first']);
  });

  it('sends changes one after the other, in order', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }), 'a');
    store.commit(op({ heading: 'B' }), 'b');
    store.commit(op({ subheading: 'C' }), 'c');
    expect(server.calls).toEqual(['edit a']);
    await settle();
    expect(server.calls).toEqual(['edit a', 'edit b', 'edit c']);
    expect(heading(server.head.document)).toBe('B');
    expect(store.get().doc).toEqual(server.head.document);
  });

  it('does not save what changes nothing', async () => {
    const { server, store } = open();
    expect(store.commit(op({ heading: heading(doc0) }))).toBe(true);
    await settle();
    expect(server.calls).toEqual([]);
    expect(store.get().canUndo).toBe(false);
  });

  it('refuses what breaks the document and says so', async () => {
    const { server, store, types } = open();
    expect(store.commit(op({ heading: '' }))).toBe(false);
    await settle();
    expect(heading(store.get().doc)).toBe(heading(doc0));
    expect(types()).toEqual(['invalid']);
    expect(server.calls).toEqual([]);
  });

  it('keeps a change the connection lost and sends it again', async () => {
    const { server, store } = open();
    server.before = [lost, lost];
    store.commit(op({ heading: 'A' }));
    await settle();
    expect(store.get().save).toBe('offline');
    expect(heading(store.get().doc)).toBe('A');
    store.commit(op({ subheading: 'B' }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.get().save).toBe('offline');
    await vi.advanceTimersByTimeAsync(4000);
    expect(store.get().save).toBe('saved');
    expect(heading(server.head.document)).toBe('A');
    expect(sub(server.head.document)).toBe('B');
    expect(server.head.number).toBe(3);
  });

  it('sends waiting changes right away when asked', async () => {
    const { server, store } = open();
    server.before = [lost];
    store.commit(op({ heading: 'A' }));
    await settle();
    expect(await store.flush()).toBe(false);
    store.retry();
    expect(await store.flush()).toBe(true);
    expect(server.head.number).toBe(2);
  });

  it('notices that a change arrived although the answer did not', async () => {
    const { server, store, events } = open();
    server.after = [lost];
    store.commit(op({ heading: 'A' }));
    await settle();
    expect(store.get().save).toBe('offline');
    store.retry();
    await settle();
    expect(store.get().save).toBe('saved');
    expect(server.head.number).toBe(2);
    expect(store.get().head.number).toBe(2);
    expect(events).toEqual([]);
    await store.undo();
    await settle();
    expect(heading(server.head.document)).toBe(heading(doc0));
  });

  it('takes back a change the server refuses and keeps the ones after it', async () => {
    const { server, store, types } = open();
    server.before = [
      () => {
        throw new ApiError(409, 'brand_locked', 'locked', null);
      },
    ];
    store.commit(op({ heading: 'A' }));
    store.commit(op({ subheading: 'B' }));
    await settle();
    expect(types()).toEqual(['refused']);
    expect(heading(store.get().doc)).toBe(heading(doc0));
    expect(sub(store.get().doc)).toBe('B');
    expect(server.head.number).toBe(2);
    expect(store.get().save).toBe('saved');
  });

  it('waits for a new login and goes on afterwards', async () => {
    const { server, store } = open();
    server.before = [
      () => {
        throw new ApiError(401, 'unauthorized', 'login', null);
      },
    ];
    store.commit(op({ heading: 'A' }));
    await settle();
    expect(store.get().save).toBe('signedOut');
    store.retry();
    await settle();
    expect(store.get().save).toBe('saved');
    expect(heading(server.head.document)).toBe('A');
  });
});

describe('gestures and typing', () => {
  it('shows a gesture without saving it', async () => {
    const { server, store } = open();
    store.preview(op({ heading: 'A' }));
    expect(heading(store.get().doc)).toBe('A');
    expect(heading(store.get().settled)).toBe(heading(doc0));
    store.preview(null);
    expect(store.get().doc).toBe(store.get().settled);
    store.preview(op({ heading: 'B' }));
    store.commit(op({ heading: 'B' }));
    await settle();
    expect(server.calls.length).toBe(1);
    expect(heading(server.head.document)).toBe('B');
  });

  it('ignores a gesture that is not possible and keeps the last one', () => {
    const { store } = open();
    store.preview(op({ heading: 'A' }));
    expect(store.preview(op({ heading: '' }))).toBe(false);
    expect(heading(store.get().doc)).toBe('A');
  });

  it('turns a burst of typing into one revision', async () => {
    const { server, store } = open();
    for (const heading of ['A', 'AB', 'ABC']) {
      store.type('heading', op({ heading }));
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(server.calls).toEqual([]);
    expect(heading(store.get().doc)).toBe('ABC');
    expect(store.get().save).toBe('saving');
    await vi.advanceTimersByTimeAsync(800);
    expect(server.calls.length).toBe(1);
    expect(heading(server.head.document)).toBe('ABC');
  });

  it('saves a burst when another field is typed into, and when asked', async () => {
    const { server, store } = open();
    store.type('heading', op({ heading: 'A' }));
    store.type('sub', op({ subheading: 'B' }));
    store.finish();
    await settle();
    expect(server.head.number).toBe(3);
    expect(heading(server.head.document)).toBe('A');
    expect(sub(server.head.document)).toBe('B');
  });

  it('hands out the newest document, with what is being typed', async () => {
    const { server, store } = open();
    store.type('heading', op({ heading: 'A' }));
    expect(heading(store.latest())).toBe('A');
    await settle();
    // Now a change of its own: what is worked out from the document comes after it
    expect(server.calls).toEqual(['edit']);
    expect(store.waiting).toBe(0);
  });

  it('hands out the document before the burst to the burst itself', async () => {
    const { server, store } = open();
    store.type('heading', op({ heading: 'A' }));
    // The next change of the same burst takes the place of the first
    expect(heading(store.latest('heading'))).toBe(heading(doc0));
    store.type('heading', op({ heading: 'AB' }));
    expect(heading(store.latest('subheading'))).toBe('AB');
    await settle();
    expect(server.calls).toEqual(['edit']);
  });

  it('undoes a burst before it is saved, and redoes it', async () => {
    const { server, store } = open();
    store.type('heading', op({ heading: 'A' }));
    await store.undo();
    expect(heading(store.get().doc)).toBe(heading(doc0));
    await vi.advanceTimersByTimeAsync(2000);
    expect(server.calls).toEqual([]);
    await store.redo();
    await settle();
    expect(heading(server.head.document)).toBe('A');
  });

  it('keeps a gesture on screen while the change before it is being saved', async () => {
    const { store } = open();
    store.commit(op({ subheading: 'B' }));
    store.preview(op({ heading: 'A' }));
    await settle();
    expect(heading(store.get().doc)).toBe('A');
    expect(sub(store.get().doc)).toBe('B');
  });
});

describe('undo and redo', () => {
  it('answers at once and tells the server afterwards', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }));
    await settle();
    void store.undo();
    expect(heading(store.get().doc)).toBe(heading(doc0));
    expect(store.get().canRedo).toBe(true);
    await settle();
    expect(server.calls).toEqual(['edit', 'undo rev2']);
    expect(server.head.document).toEqual(store.get().doc);
    void store.redo();
    expect(heading(store.get().doc)).toBe('A');
    await settle();
    expect(heading(server.head.document)).toBe('A');
    expect(server.head.source).toBe('manual');
  });

  it('never sends a change that was undone before its turn', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }), 'a');
    store.commit(op({ subheading: 'B' }), 'b');
    void store.undo();
    await settle();
    expect(server.calls).toEqual(['edit a']);
    expect(store.get().doc).toEqual(server.head.document);
  });

  it('undoes a change that is being sent right now', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }));
    void store.undo();
    await settle();
    expect(server.calls).toEqual(['edit', 'undo rev2']);
    expect(heading(server.head.document)).toBe(heading(doc0));
  });

  it('drops an undo that is taken back before its turn', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }));
    void store.undo();
    void store.redo();
    await settle();
    expect(server.calls).toEqual(['edit']);
    expect(heading(server.head.document)).toBe('A');
    void store.undo();
    await settle();
    expect(heading(server.head.document)).toBe(heading(doc0));
  });

  it('undoes several changes of the same field, newest first', async () => {
    const { server, store, events } = open();
    for (const heading of ['A', 'B', 'C']) store.commit(op({ heading }));
    await settle();
    for (const expected of ['B', 'A', heading(doc0)]) {
      void store.undo();
      await settle();
      expect(heading(server.head.document)).toBe(expected);
    }
    for (const expected of ['A', 'B', 'C']) {
      void store.redo();
      await settle();
      expect(heading(server.head.document)).toBe(expected);
    }
    expect(events).toEqual([]);
  });

  it('forgets redo after a new change', async () => {
    const { store } = open();
    store.commit(op({ heading: 'A' }));
    void store.undo();
    store.commit(op({ heading: 'B' }));
    expect(store.get().canRedo).toBe(false);
    await settle();
    expect(heading(store.get().doc)).toBe('B');
  });

  it('brings back a removed section where it was', async () => {
    const { server, store } = open();
    const section = createSection('text');
    store.commit([{ op: 'add_section', pageId: home.id, section, index: 0 } as EditOp]);
    store.commit([{ op: 'remove_section', pageId: home.id, sectionId: section.id } as EditOp]);
    void store.undo();
    await settle();
    expect(server.head.document.pages[0]!.sections[0]!.id).toBe(section.id);
    expect(store.get().doc).toEqual(server.head.document);
  });
});

describe('revisions made by the server', () => {
  it('undoes and redoes an accepted AI proposal', async () => {
    const { server, store, types } = open();
    store.commit(op({ subheading: 'mine' }));
    await store.adopt(async (base) => {
      expect(base).toBe(server.head.id);
      const r = server.other(op({ heading: 'AI' }), 'ai');
      return { revision: r, document: r.document, changed: true };
    });
    expect(heading(store.get().doc)).toBe('AI');
    await store.undo();
    expect(heading(server.head.document)).toBe(heading(doc0));
    expect(sub(server.head.document)).toBe('mine');
    await store.redo();
    expect(heading(server.head.document)).toBe('AI');
    await store.undo();
    await store.undo();
    await settle();
    expect(server.head.document).toEqual(doc0);
    expect(types()).toEqual(['undone', 'undone', 'undone']);
  });

  it('puts changes made meanwhile on top of the result', async () => {
    const { server, store } = open();
    let done!: () => void;
    const work = store.adopt(async () => {
      await new Promise<void>((ok) => (done = ok));
      const r = server.other(op({ heading: 'AI' }), 'ai');
      return { revision: r, document: r.document, changed: true };
    });
    await settle();
    store.commit(op({ subheading: 'mine' }));
    await settle();
    expect(server.calls).toEqual([]);
    done();
    await work;
    await settle();
    expect(heading(server.head.document)).toBe('AI');
    expect(sub(server.head.document)).toBe('mine');
    void store.undo();
    await settle();
    expect(sub(server.head.document)).toBe(sub(doc0));
    expect(heading(server.head.document)).toBe('AI');
    await store.undo();
    expect(heading(server.head.document)).toBe(heading(doc0));
  });

  it('takes in the result of an AI run, and undo takes it back', async () => {
    const { server, store, events } = open();
    store.commit(op({ subheading: 'mine' }));
    await settle();
    const ai = server.other(op({ heading: 'AI' }), 'ai');
    expect(await store.pull(ai.id)).toBe(true);
    expect(heading(store.get().doc)).toBe('AI');
    expect(store.get().head.id).toBe(ai.id);
    await store.undo();
    expect(heading(server.head.document)).toBe(heading(doc0));
    expect(sub(server.head.document)).toBe('mine');
    void store.undo();
    await settle();
    expect(sub(server.head.document)).toBe(sub(doc0));
    expect(events.map((e) => e.type)).toEqual(['undone']);
  });

  it('keeps what was changed while the AI was saving its result', async () => {
    const { server, store, types } = open();
    const ai = server.other(op({ heading: 'AI' }), 'ai');
    // The screen does not know about it yet, so this change starts from the revision before
    store.commit(op({ subheading: 'mine' }));
    await settle();
    expect(store.get().save).toBe('conflict');
    await store.pull(ai.id);
    await settle();
    expect(store.get()).toMatchObject({ save: 'saved', conflict: null });
    expect(heading(server.head.document)).toBe('AI');
    expect(sub(server.head.document)).toBe('mine');
    expect(types()).toEqual([]);
    void store.undo();
    await settle();
    expect(sub(server.head.document)).toBe(sub(doc0));
    await store.undo();
    expect(server.head.document).toEqual(doc0);
  });

  it('does not undo below what others saved after the AI', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }));
    await settle();
    const ai = server.other(op({ heading: 'AI' }), 'ai');
    server.other(op({ heading: 'someone else' }));
    await store.pull(ai.id);
    expect(heading(store.get().doc)).toBe('someone else');
    // The next undo goes by the list of revisions, newest first, and asks the server
    await store.undo();
    expect(heading(server.head.document)).toBe('AI');
  });

  it('takes in a result only once', async () => {
    const { server, store } = open();
    const ai = server.other(op({ heading: 'AI' }), 'ai');
    await store.pull(ai.id);
    await store.pull(ai.id);
    await store.undo();
    expect(heading(server.head.document)).toBe(heading(doc0));
    expect(server.revs).toHaveLength(3);
  });

  it('restores an old revision, and undo returns to the one before', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }));
    store.commit(op({ heading: 'B' }));
    await settle();
    await store.restoreRevision(server.revs[0]!);
    expect(heading(store.get().doc)).toBe(heading(doc0));
    await store.undo();
    expect(heading(server.head.document)).toBe('B');
    await store.redo();
    expect(heading(server.head.document)).toBe(heading(doc0));
    await store.undo();
    void store.undo();
    await settle();
    expect(heading(server.head.document)).toBe('A');
  });

  it('asks before undoing a revision that later ones overlap', async () => {
    const { server, store, events } = open();
    store.commit(op({ heading: 'A' }));
    store.commit(op({ heading: 'B' }));
    await settle();
    await store.undoRevision(server.revs[1]!);
    const asked = events.at(-1)!;
    expect(asked.type).toBe('undoOverlap');
    expect(server.head.number).toBe(3);
    if (asked.type === 'undoOverlap') asked.force();
    await settle();
    expect(heading(server.head.document)).toBe(heading(doc0));
  });

  it('does not touch the server while own changes cannot be saved', async () => {
    const { server, store, types } = open();
    server.before = [lost];
    store.commit(op({ heading: 'A' }));
    await settle();
    const work = vi.fn();
    expect(await store.adopt(work)).toBeNull();
    expect(work).not.toHaveBeenCalled();
    expect(types()).toEqual(['unsaved']);
  });
});

describe('a step of the server that fails', { timeout: 2_000 }, () => {
  it('can be tried again after others have saved', async () => {
    const { server, store, types } = open();
    server.other(op({ subheading: 'theirs' }));
    await store.restoreRevision(server.revs[0]!);
    await settle();
    // Nothing waits here, so the version of the others is on the screen now
    expect(types()).toEqual(['refused']);
    expect(sub(store.get().doc)).toBe('theirs');
    await store.restoreRevision(server.revs[0]!);
    expect(server.head.document).toEqual(doc0);
    expect(types()).toEqual(['refused', 'restored']);
  });

  it('shows what it has done when only the answer got lost', async () => {
    const { server, store } = open();
    server.other(op({ heading: 'AI' }), 'ai');
    await store.catchUp();
    server.after = [lost];
    await store.undo();
    await settle();
    expect(heading(store.get().doc)).toBe(heading(doc0));
    // The next change is not taken for the work of somebody else
    store.commit(op({ heading: 'mine' }));
    await settle();
    expect(store.get()).toMatchObject({ save: 'saved', conflict: null });
    expect(heading(server.head.document)).toBe('mine');
  });
});

describe('undo and redo while the server is at work', { timeout: 2_000 }, () => {
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const AT_WORK = 300;
  /** Two saved changes of the heading, and a server that takes its time from now on. */
  async function slow() {
    const all = open();
    all.store.commit(op({ heading: 'A' }));
    all.store.commit(op({ heading: 'B' }));
    await settle();
    const { server } = all;
    const late =
      <A extends unknown[], R>(call: (...a: A) => Promise<R>) =>
      async (...a: A) => {
        const answer = await call(...a);
        await new Promise((ok) => setTimeout(ok, AT_WORK));
        return answer;
      };
    server.edit = late(server.edit);
    server.undo = late(server.undo);
    server.restore = late(server.restore);
    server.revisions = late(server.revisions);
    return { ...all, first: server.revs[0]! };
  }

  it('leaves alone what is typed after the undo of a version that is being restored', async () => {
    for (const typed of ['still', 'already saved', 'under the pointer'] as const) {
      const { server, store, first, types } = await slow();
      void store.restoreRevision(first);
      await wait(100);
      void store.undo();
      await wait(100);
      const since = op({ subheading: 'since' });
      if (typed === 'still') store.type('sub', since);
      else if (typed === 'already saved') store.commit(since);
      else store.preview(since);
      await wait(200);
      expect(sub(store.get().doc), typed).toBe('since');
      if (typed === 'under the pointer') store.commit(since);
      await wait(3000);
      expect(sub(server.head.document), typed).toBe('since');
      expect(heading(server.head.document), typed).toBe(heading(doc0));
      expect(types(), typed).toEqual(['restored']);
      // One at a time, as always
      await store.undo();
      await wait(1000);
      expect(sub(server.head.document), typed).toBe(sub(doc0));
      void store.undo();
      await wait(1000);
      expect(heading(server.head.document), typed).toBe('B');
    }
  });

  it('takes back the version itself when nothing was typed', async () => {
    const { server, store, first } = await slow();
    void store.restoreRevision(first);
    await wait(100);
    void store.undo();
    await wait(1000);
    expect(heading(server.head.document)).toBe('B');
    void store.redo();
    await wait(1000);
    expect(heading(server.head.document)).toBe(heading(doc0));
  });

  it('takes back at once what was typed meanwhile, and redo brings it back', async () => {
    for (const typed of ['still', 'done'] as const) {
      const { server, store, first } = await slow();
      void store.restoreRevision(first);
      await wait(100);
      if (typed === 'still') store.type('sub', op({ subheading: 'mine' }));
      else store.commit(op({ subheading: 'mine' }));
      void store.undo();
      expect(sub(store.get().doc), typed).toBe(sub(doc0));
      await wait(1000);
      expect(heading(server.head.document), typed).toBe(heading(doc0));
      expect(server.head.source, typed).toBe('restore');
      expect(store.get().canRedo, typed).toBe(true);
      await store.redo();
      await wait(1000);
      expect(sub(server.head.document), typed).toBe('mine');
      expect(heading(server.head.document), typed).toBe(heading(doc0));
    }
  });

  it('has nothing to redo from before a version that was restored', async () => {
    const { store, first } = await slow();
    void store.undo();
    await wait(1000);
    expect(store.get().canRedo).toBe(true);
    void store.restoreRevision(first);
    await wait(1000);
    expect(store.get().canRedo).toBe(false);
  });

  it('takes back one step for every time it was pressed', async () => {
    const { server, store, first, types } = await slow();
    void store.restoreRevision(first);
    await wait(100);
    void store.undo();
    void store.undo();
    await wait(3000);
    expect(types()).toEqual(['restored', 'restored']);
    expect(heading(server.head.document)).toBe('A');

    // The same when the second time comes while the first is on its way
    void store.redo();
    await wait(1000);
    void store.redo();
    await wait(100);
    void store.redo();
    await wait(3000);
    expect(heading(server.head.document)).toBe(heading(doc0));
    void store.undo();
    await wait(100);
    void store.undo();
    await wait(3000);
    expect(heading(server.head.document)).toBe('A');
    expect(types()).not.toContain('refused');
  });

  it('leaves alone what is typed while an earlier undo is on its way', async () => {
    for (const typed of ['still', 'done'] as const) {
      const { server, store, first } = await slow();
      void store.restoreRevision(first);
      await wait(1000);
      store.commit(op({ heading: 'C' }));
      await wait(1000);
      void store.undo();
      await wait(100);
      // The version, once the server has taken back C
      void store.undo();
      await wait(100);
      if (typed === 'still') store.type('sub', op({ subheading: 'since' }));
      else store.commit(op({ subheading: 'since' }));
      await wait(3000);
      expect(sub(server.head.document), typed).toBe('since');
      expect(store.get().doc, typed).toEqual(server.head.document);
      // Going back to the version before would take along what is saved by then
      expect(heading(server.head.document), typed).toBe(typed === 'still' ? 'B' : heading(doc0));
    }
  });

  it('counts what is typed during a redo as newer than that', async () => {
    const { server, store, first } = await slow();
    void store.restoreRevision(first);
    await wait(1000);
    void store.undo();
    await wait(1000);
    void store.redo();
    await wait(100);
    store.commit(op({ subheading: 'since' }));
    await wait(1000);
    expect(heading(server.head.document)).toBe(heading(doc0));
    void store.undo();
    await wait(1000);
    expect(sub(server.head.document)).toBe(sub(doc0));
    expect(heading(server.head.document)).toBe(heading(doc0));
  });

  it('has nothing to redo once something was typed during an undo', async () => {
    const { server, store, first } = await slow();
    void store.restoreRevision(first);
    await wait(1000);
    void store.undo();
    await wait(100);
    store.commit(op({ subheading: 'since' }));
    await wait(1000);
    // The version would take away what was typed
    expect(store.get().canRedo).toBe(false);
    expect(heading(server.head.document)).toBe('B');
    expect(sub(server.head.document)).toBe('since');
  });

  it('takes back an own change at once while the result of an AI run is being read', async () => {
    const { server, store } = await slow();
    const { id } = server.other(op({ subheading: 'AI' }), 'ai');
    const { draft } = server;
    server.draft = async () => {
      const answer = await draft();
      await new Promise((ok) => setTimeout(ok, AT_WORK));
      return answer;
    };
    void store.pull(id);
    await wait(100);
    void store.undo();
    expect(heading(store.get().doc)).toBe('A');
    await wait(2000);
    expect(heading(server.head.document)).toBe('A');
    expect(sub(server.head.document)).toBe('AI');
    void store.redo();
    await wait(1000);
    expect(heading(server.head.document)).toBe('B');
    expect(sub(server.head.document)).toBe('AI');
  });

  it('leaves alone what is typed while the list of older versions is loading', async () => {
    const { server, first } = await slow();
    server.restored(first.id);
    const { store } = open(server);
    void store.undo();
    await wait(100);
    store.type('sub', op({ subheading: 'since' }));
    await wait(3000);
    expect(sub(server.head.document)).toBe('since');
    expect(store.get().save).toBe('saved');
  });

  it('leaves alone what is typed after a redo', async () => {
    const { server, store, first } = await slow();
    void store.restoreRevision(first);
    await wait(1000);
    void store.undo();
    await wait(100);
    void store.redo();
    store.type('sub', op({ subheading: 'since' }));
    await wait(3000);
    expect(sub(server.head.document)).toBe('since');
    expect(sub(store.get().doc)).toBe('since');
  });
});

describe('undo after a reload', () => {
  async function edited() {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }));
    store.commit(op({ heading: 'B' }));
    await settle();
    return server;
  }
  it('takes back older revisions, newest first, and stops at the start', async () => {
    const server = await edited();
    const { store, types } = open(server);
    await store.loadRevisions();
    expect(store.get().canUndo).toBe(true);
    await store.undo();
    expect(heading(server.head.document)).toBe('A');
    await store.undo();
    expect(heading(server.head.document)).toBe(heading(doc0));
    await store.undo();
    expect(types()).toEqual(['undone', 'undone', 'nothingToUndo']);
    await settle();
    expect(store.get().canUndo).toBe(false);
    await store.redo();
    await store.redo();
    expect(heading(server.head.document)).toBe('B');
    expect(store.get().canRedo).toBe(false);
  });

  it('leaves a change alone that was made while the list was loading', async () => {
    const { server, store } = open();
    const { revisions } = server;
    server.revisions = async (before) => {
      await new Promise((ok) => setTimeout(ok, 100));
      return revisions(before);
    };
    // Nothing to undo here, so the server is asked. The change comes after the key press
    void store.undo();
    store.commit(op({ heading: 'A' }));
    await vi.advanceTimersByTimeAsync(500);
    expect(heading(store.get().doc)).toBe('A');
    expect(server.calls).toEqual(['edit']);
  });

  it('can take back a redo from before the reload', async () => {
    const server = await edited();
    const first = open(server);
    await first.store.undo();
    await first.store.redo();
    expect(heading(server.head.document)).toBe('B');
    const { store } = open(server);
    await store.undo();
    expect(heading(server.head.document)).toBe('A');
  });

  it('returns to the revision before a restore', async () => {
    const server = await edited();
    await open(server).store.restoreRevision(server.revs[0]!);
    const { store } = open(server);
    await store.undo();
    expect(heading(server.head.document)).toBe('B');
  });
});

describe('two people at once', { timeout: 2_000 }, () => {
  it('stops and says so, then merges both', async () => {
    const { server, store, types } = open();
    server.other(op({ heading: 'theirs' }));
    store.commit(op({ subheading: 'mine' }));
    await settle();
    expect(store.get().save).toBe('conflict');
    expect(store.get().conflict).not.toBeNull();
    expect(sub(store.get().doc)).toBe('mine');
    expect(server.head.number).toBe(2);
    await store.merge();
    expect(store.get().save).toBe('saved');
    expect(store.get().conflict).toBeNull();
    expect(heading(server.head.document)).toBe('theirs');
    expect(sub(server.head.document)).toBe('mine');
    expect(types()).toEqual(['merged']);
    void store.undo();
    await settle();
    expect(heading(server.head.document)).toBe('theirs');
    expect(sub(server.head.document)).toBe(sub(doc0));
  });

  it('can give up the own changes', async () => {
    const { server, store, types } = open();
    server.other(op({ heading: 'theirs' }));
    store.commit(op({ heading: 'mine' }));
    await settle();
    await store.reload();
    expect(heading(store.get().doc)).toBe('theirs');
    expect(store.get().save).toBe('saved');
    expect(types()).toEqual(['reloaded']);
  });

  it('says when a change no longer has a place', async () => {
    const { server, store, types } = open();
    const section = createSection('text');
    store.commit([{ op: 'add_section', pageId: home.id, section, index: 1 } as EditOp]);
    await settle();
    server.other([{ op: 'remove_section', pageId: home.id, sectionId: section.id } as EditOp]);
    store.commit([
      {
        op: 'update_section',
        pageId: home.id,
        sectionId: section.id,
        changes: { props: { heading: 'mine' } },
      } as EditOp,
    ]);
    store.commit(op({ heading: 'kept' }));
    await settle();
    await store.merge();
    expect(types()).toEqual(['mergedPartly']);
    expect(heading(server.head.document)).toBe('kept');
  });

  it('is over when the own changes are undone', async () => {
    const { server, store } = open();
    server.other(op({ heading: 'theirs' }));
    store.commit(op({ subheading: 'mine' }));
    await settle();
    void store.undo();
    await settle();
    expect(store.get().conflict).toBeNull();
    expect(store.get().save).toBe('saved');
    expect(heading(store.get().doc)).toBe('theirs');
  });
});

describe('the question after others have saved', { timeout: 2_000 }, () => {
  /** What the question says, once everything that waits has been sent. */
  async function asked(store: EditorStore) {
    await settle();
    expect(store.get().save).toBe('conflict');
    return store.get().conflict!.overlapping;
  }
  /** Long enough to read a question before it is answered. */
  const read = () => vi.advanceTimersByTimeAsync(1000);

  it('names no place where the changes do not touch each other', async () => {
    const { server, store } = open();
    server.other(op({ heading: 'theirs' }));
    store.commit(op({ subheading: 'mine' }));
    expect(await asked(store)).toEqual([]);
  });

  it('names the place that an undo would put back', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'mine' }));
    await settle();
    server.other(op({ heading: 'theirs' }));
    void store.undo();
    expect(await asked(store)).toEqual([place('heading')]);
    expect(heading(server.head.document)).toBe('theirs');
    await store.merge();
    expect(heading(server.head.document)).toBe(heading(doc0));
  });

  it('names the places of everything that waits, not only of the first change', async () => {
    const server = new FakeServer(doc0);
    const section = createSection('features');
    const item = (id: string, title: string) => ({ id, title, body: '' });
    const items = (...list: object[]): EditOp[] => [
      {
        op: 'update_section',
        pageId: home.id,
        sectionId: section.id,
        changes: { props: { items: list } },
      } as EditOp,
    ];
    server.other([{ op: 'add_section', pageId: home.id, section } as EditOp]);
    const { store } = open(server);
    server.before = [lost];
    store.commit(op({ heading: 'mine' }));
    store.commit(items(item('itm_mine000001', 'mine')));
    await settle();
    server.other(items(item('itm_theirs0001', 'theirs')));
    store.retry();
    expect(await asked(store)).toEqual([`section:${section.id}#props.items`]);
  });

  describe('a translation that others have written meanwhile', () => {
    const FORM = 'sec_form000001';
    const fields = [
      { id: 'fld_name000001', name: 'name', label: 'Name', type: 'text', required: true },
      { id: 'fld_size000001', name: 'size', label: 'Size', type: 'text', required: false },
    ];
    const menu = [
      { id: 'nav_home000001', label: 'Home', pageId: home.id },
      { id: 'nav_more000001', label: 'More', pageId: home.id },
    ];
    const hotspots = [{ id: 'hsp_lamp000001', label: 'Lamp', position: [0, 0, 0] }];
    const form = (list: typeof fields): EditOp =>
      ({
        op: 'update_section',
        pageId: home.id,
        sectionId: FORM,
        changes: { props: { fields: list } },
      }) as EditOp;
    const base = applyOps(doc0, [
      {
        op: 'add_section',
        pageId: home.id,
        section: { ...createSection('contact_form'), id: FORM },
      },
      form(fields),
      ...op({ secondaryCta: { label: 'Call', action: { type: 'tel', number: '0311112222' } } }),
      { op: 'set_navigation', items: menu },
      {
        op: 'set_scene',
        pageId: home.id,
        scene: { ...createScene('product_turntable', 'Test'), hotspots },
      },
      { op: 'update_meta', changes: { languages: [{ lang: 'en', publish: true }] } },
    ] as EditOp[]).document;
    const translated = (key: string, v = 'theirs') =>
      [
        { op: 'set_translations', lang: 'en', entries: { [key]: { v, s: 'approved', h: 'h' } } },
      ] as EditOp[];
    const FIELD = `section:${FORM}.props.fields[fld_size000001].label`;
    const noField = [form(fields.slice(0, 1))];

    it.each<[what: string, key: string, gone: EditOp[]]>([
      ['a field of a form', FIELD, noField],
      [
        'an entry of the menu',
        'nav:nav_more000001.label',
        [{ op: 'set_navigation', items: menu.slice(0, 1) }],
      ],
      [
        'a button',
        `section:${hero.id}.props.secondaryCta.label`,
        [
          {
            op: 'update_section',
            pageId: home.id,
            sectionId: hero.id,
            changes: {},
            unset: ['props.secondaryCta'],
          },
        ],
      ],
      [
        'a point in the 3D',
        `scene:${home.id}.hotspots[hsp_lamp000001].label`,
        [{ op: 'update_scene', pageId: home.id, changes: { hotspots: [] } }],
      ],
      [
        'the language',
        `section:${hero.id}.props.heading`,
        [{ op: 'update_meta', changes: {}, unset: ['languages'] }],
      ],
    ])('is named when it goes with %s', async (_, key, gone) => {
      const { server, store } = open(new FakeServer(base));
      server.other(translated(key));
      store.commit(gone);
      expect(await asked(store)).toEqual([`translation:en#${key}`]);
      await read();
      await store.merge();
      expect(store.get().save).toBe('saved');
    });

    it('is named once when its whole section goes, as that section', async () => {
      const { server, store } = open(new FakeServer(base));
      server.other(translated(FIELD));
      store.commit([{ op: 'remove_section', pageId: home.id, sectionId: FORM }]);
      expect(await asked(store)).toEqual([`section:${FORM}`]);
    });

    it('is no reason to ask about a list that keeps its entry', async () => {
      const { server, store } = open(new FakeServer(base));
      server.other(translated(FIELD));
      store.commit([form([...fields].reverse())]);
      store.commit([{ op: 'set_navigation', items: menu.slice(0, 1) }]);
      expect(await asked(store)).toEqual([]);
      await store.merge();
      expect(server.head.document.translations!.en![FIELD]).toMatchObject({ v: 'theirs' });
    });

    it('is no reason either when others have added its entry with it', async () => {
      const { server, store } = open(new FakeServer(base));
      const added = { ...fields[1]!, id: 'fld_more000001', name: 'more' };
      server.other([
        form([...fields, added]),
        ...translated(`section:${FORM}.props.fields[${added.id}].label`),
      ]);
      store.commit(op({ heading: 'mine' }));
      expect(await asked(store)).toEqual([]);
    });

    it('is asked about again when it is written after the question', async () => {
      const { server, store } = open(new FakeServer(base));
      server.other(op({ heading: 'theirs' }));
      store.commit(noField);
      expect(await asked(store)).toEqual([]);
      server.other(translated(FIELD));
      await store.merge();
      expect(await asked(store)).toEqual([`translation:en#${FIELD}`]);
      expect(server.head.document.translations!.en![FIELD]).toMatchObject({ v: 'theirs' });
    });
  });

  it('names a place that a restored version has changed', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }));
    store.commit(op({ subheading: 'B' }));
    await settle();
    server.restored(server.revs[0]!.id);
    store.commit(op({ heading: 'mine' }));
    expect(await asked(store)).toEqual([place('heading')]);
    await store.merge();
    // The rest of the restored version stays
    expect(heading(server.head.document)).toBe('mine');
    expect(sub(server.head.document)).toBe(sub(doc0));
  });

  it('comes again when others have saved at one more place before the answer', async () => {
    const { server, store, types } = open();
    server.other(op({ subheading: 'theirs' }));
    store.commit(op({ heading: 'mine' }));
    expect(await asked(store)).toEqual([]);
    server.other(op({ heading: 'theirs' }));
    await store.merge();
    expect(await asked(store)).toEqual([place('heading')]);
    expect(heading(server.head.document)).toBe('theirs');
    expect(types()).toEqual([]);
    await read();
    await store.merge();
    expect(heading(server.head.document)).toBe('mine');
    expect(sub(server.head.document)).toBe('theirs');
    expect(types()).toEqual(['merged']);
  });

  it('comes again when others save while the changes are on their way', async () => {
    const { server, store, types } = open();
    server.other(op({ subheading: 'theirs' }));
    store.commit(op({ heading: 'mine' }));
    expect(await asked(store)).toEqual([]);
    server.after = [() => void server.other(op({ heading: 'theirs' }))];
    await store.merge();
    expect(await asked(store)).toEqual([place('heading')]);
    expect(heading(server.head.document)).toBe('theirs');
    expect(types()).toEqual([]);
  });

  it('counts a change made while it stands', async () => {
    const { server, store } = open();
    server.other(op({ heading: 'theirs' }));
    store.commit(op({ subheading: 'mine' }));
    expect(await asked(store)).toEqual([]);
    store.commit(op({ heading: 'mine' }));
    expect(store.get().conflict).toEqual({ overlapping: [place('heading')] });
    void store.undo();
    expect(store.get().conflict).toEqual({ overlapping: [] });
    void store.redo();
    expect(store.get().conflict).toEqual({ overlapping: [place('heading')] });
  });

  it('takes no answer that was meant for the question before', async () => {
    const { server, store } = open();
    server.other(op({ heading: 'theirs' }));
    store.commit(op({ subheading: 'mine' }));
    expect(await asked(store)).toEqual([]);
    // Pressing the button leaves the field, which finishes what is typed there
    store.type('heading', op({ heading: 'mine' }));
    store.finish();
    await store.merge();
    expect(await asked(store)).toEqual([place('heading')]);
    expect(heading(server.head.document)).toBe('theirs');
    await read();
    await store.merge();
    expect(heading(server.head.document)).toBe('mine');
  });

  it('takes a double click as one answer', async () => {
    const { server, store } = open();
    server.other(op({ subheading: 'theirs' }));
    store.commit(op({ heading: 'mine' }));
    await asked(store);
    server.other(op({ heading: 'theirs' }));
    void store.merge();
    await vi.advanceTimersByTimeAsync(200);
    void store.merge();
    expect(await asked(store)).toEqual([place('heading')]);
    expect(heading(server.head.document)).toBe('theirs');
  });

  it('does not say that nothing overlaps when that could not be found out', async () => {
    const { server, store, types } = open();
    server.other(op({ heading: 'theirs' }));
    const denied = () => {
      throw new ApiError(403, 'forbidden', 'no', null);
    };
    // The change is answered, but not the request for the newest version
    server.before = [() => {}, denied];
    store.commit(op({ heading: 'mine' }));
    expect(await asked(store)).toBeNull();
    await store.merge();
    expect(await asked(store)).toEqual([place('heading')]);
    expect(heading(server.head.document)).toBe('theirs');
    expect(types()).toEqual([]);
  });

  it('waits for the connection when the newest version cannot be loaded', async () => {
    const { server, store, events } = open();
    server.other(op({ heading: 'theirs' }));
    server.before = [() => {}, lost];
    store.commit(op({ heading: 'mine' }));
    await settle();
    expect(store.get()).toMatchObject({ save: 'offline', conflict: null });
    await vi.advanceTimersByTimeAsync(2000);
    expect(await asked(store)).toEqual([place('heading')]);
    expect(events).toEqual([]);
  });

  it('is asked before what waits goes over others, also when an AI run has ended', async () => {
    const { server, store, types } = open();
    server.other(op({ heading: 'theirs' }));
    const ai = server.other([{ op: 'update_meta', changes: { name: 'AI' } }], 'ai');
    store.commit(op({ heading: 'mine' }));
    await settle();
    await store.pull(ai.id);
    expect(await asked(store)).toEqual([place('heading')]);
    expect(heading(server.head.document)).toBe('theirs');
    await read();
    await store.merge();
    expect(heading(server.head.document)).toBe('mine');
    expect(server.head.document.meta.name).toBe('AI');
    expect(types()).toEqual(['merged']);
  });

  it('is asked when a proposal comes back with what others saved', async () => {
    const { server, store } = open();
    let done!: () => void;
    const work = store.adopt(async () => {
      await new Promise<void>((ok) => (done = ok));
      // The server puts a proposal on top of the newest version
      server.other(op({ heading: 'theirs' }));
      const r = server.other([{ op: 'update_meta', changes: { name: 'AI' } }], 'ai');
      return { revision: r, document: r.document, changed: true };
    });
    await settle();
    store.commit(op({ heading: 'mine' }));
    done();
    await work;
    expect(await asked(store)).toEqual([place('heading')]);
    expect(heading(server.head.document)).toBe('theirs');
  });

  it('does not undo below what others saved before a proposal', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'mine' }));
    await settle();
    await store.adopt(async () => {
      server.other(op({ heading: 'theirs' }));
      const r = server.other([{ op: 'update_meta', changes: { name: 'AI' } }], 'ai');
      return { revision: r, document: r.document, changed: true };
    });
    expect(heading(store.get().doc)).toBe('theirs');
    await store.undo();
    await settle();
    expect(server.head.document.meta.name).toBe(doc0.meta.name);
    // The older change lies under theirs now, so it cannot be the next one to go
    await store.undo();
    await settle();
    expect(heading(server.head.document)).toBe('mine');
  });

  it('ends an undo that somebody else was faster with', async () => {
    const { server, store, events } = open();
    store.commit(op({ heading: 'mine' }));
    await settle();
    const { store: other } = open(server);
    await other.undoRevision(server.revs[1]!);
    void store.undo();
    expect(await asked(store)).toEqual([place('heading')]);
    await store.merge();
    await settle();
    expect(store.get().save).toBe('saved');
    expect(store.waiting).toBe(0);
    expect(events.filter((e) => e.type === 'refused')).toEqual([]);
    expect(store.get().doc).toEqual(server.head.document);
    expect(heading(server.head.document)).toBe(heading(doc0));
  });

  it('shows an undo at once, also when the newest version cannot be loaded', async () => {
    const { server, store, types } = open();
    server.other(op({ heading: 'theirs' }));
    store.commit(op({ heading: 'mine' }));
    await settle();
    const { conflict } = store.get();
    server.before = [lost];
    void store.undo();
    expect(heading(store.get().doc)).toBe(heading(doc0));
    // The question does not turn into another one just before it goes away
    expect(store.get().conflict).toEqual(conflict);
    await settle();
    expect(types()).toEqual(['refused']);
    expect(store.get().save).toBe('conflict');
    await store.reload();
    expect(heading(store.get().doc)).toBe('theirs');
  });
});

describe('what is typed while the newest version is loading', { timeout: 2_000 }, () => {
  const LOADING = 300;
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const page = (changes: object): EditOp[] => [
    { op: 'update_page', pageId: home.id, changes } as EditOp,
  ];
  const { title } = home;
  /** A question about the heading, and a server that takes its time to hand out the draft. */
  async function asked() {
    const all = open();
    all.server.other(op({ heading: 'theirs' }));
    all.store.commit(op({ heading: 'mine' }));
    await settle();
    expect(all.store.get().conflict).toEqual({ overlapping: [place('heading')] });
    await wait(1000);
    const { draft } = all.server;
    all.server.draft = async () => {
      const answer = await draft();
      await new Promise((ok) => setTimeout(ok, LOADING));
      return answer;
    };
    return all;
  }
  /** Both ways to give up the own change. */
  const ways: [string, (store: EditorStore) => void][] = [
    ['the button', (store) => void store.reload()],
    ['an undo of the last waiting change', (store) => void store.undo()],
  ];

  describe.each(ways)('after %s', (_, giveUp) => {
    it('goes on top of that version, and only the rest is given up', async () => {
      const { server, store, types } = await asked();
      giveUp(store);
      store.commit(op({ subheading: 'since' }));
      await wait(LOADING + 100);
      expect(heading(store.get().doc)).toBe('theirs');
      expect(sub(store.get().doc)).toBe('since');
      expect(store.get()).toMatchObject({ save: 'saved', conflict: null });
      expect(server.head.document).toEqual(store.get().doc);
      expect(types()).toEqual(['reloaded']);
      await store.undo();
      await wait(100);
      expect(sub(server.head.document)).toBe(sub(doc0));
      expect(heading(server.head.document)).toBe('theirs');
    });

    it('stays when the typing still goes on', async () => {
      const { server, store } = await asked();
      giveUp(store);
      await wait(LOADING - 50);
      store.type('title', page({ title: 'sin' }));
      await wait(100);
      expect(store.get().doc.pages[0]!.title).toBe('sin');
      store.type('title', page({ title: 'since' }));
      await wait(1000);
      expect(server.head.document.pages[0]!.title).toBe('since');
      expect(heading(server.head.document)).toBe('theirs');
    });

    it('is asked about when it goes over what the others have saved', async () => {
      const { server, store, types } = await asked();
      giveUp(store);
      store.commit(op({ subheading: 'since' }));
      store.type('heading', op({ heading: 'since' }));
      await wait(LOADING + 100);
      expect(store.get().conflict).toEqual({ overlapping: [place('heading')] });
      expect(heading(server.head.document)).toBe('theirs');
      expect(types()).toEqual([]);
      await wait(1000);
      void store.merge();
      await wait(LOADING + 100);
      expect(heading(server.head.document)).toBe('since');
      expect(sub(server.head.document)).toBe('since');
    });

    it('stays when that version cannot be loaded', async () => {
      const { server, store, types } = await asked();
      server.draft = async () => lost();
      giveUp(store);
      store.commit(op({ subheading: 'since' }));
      await wait(LOADING + 100);
      expect(types()).toEqual(['refused']);
      expect(store.get().save).toBe('conflict');
      expect(sub(store.get().doc)).toBe('since');
    });
  });

  it('gives up what was being typed when the button was pressed', async () => {
    const { server, store } = await asked();
    store.type('title', page({ title: 'before' }));
    void store.reload();
    await wait(LOADING + 1000);
    expect(store.get().doc).toEqual(server.head.document);
    expect(server.head.document.pages[0]!.title).toBe(title);
    expect(store.get().canUndo).toBe(true);
    expect(server.calls.filter((c) => c === 'edit').length).toBe(1);
  });

  it('says when it had its place in what was given up', async () => {
    const { server, store, types } = await asked();
    const section = createSection('text');
    store.commit([{ op: 'add_section', pageId: home.id, section, index: 1 } as EditOp]);
    void store.reload();
    store.commit([
      {
        op: 'update_section',
        pageId: home.id,
        sectionId: section.id,
        changes: { props: { heading: 'since' } },
      } as EditOp,
    ]);
    await wait(LOADING + 100);
    expect(types()).toEqual(['mergedPartly']);
    expect(store.get().save).toBe('saved');
    expect(store.get().doc).toEqual(server.head.document);
  });

  it('is not given up by a second answer to a double click', async () => {
    const { server, store, types } = await asked();
    void store.reload();
    await wait(50);
    void store.reload();
    await wait(LOADING - 30);
    store.commit(op({ subheading: 'since' }));
    await wait(1000);
    expect(sub(server.head.document)).toBe('since');
    expect(types()).toEqual(['reloaded']);
  });

  it('is asked about after "Overwrite with mine" too, also in the middle of a word', async () => {
    const { server, store } = open();
    server.other(op({ heading: 'theirs' }));
    store.commit(op({ subheading: 'mine' }));
    await settle();
    expect(store.get().conflict).toEqual({ overlapping: [] });
    const { draft } = server;
    server.draft = async () => {
      const answer = await draft();
      await new Promise((ok) => setTimeout(ok, LOADING));
      return answer;
    };
    void store.merge();
    await wait(LOADING - 50);
    store.type('heading', op({ heading: 'since' }));
    await wait(2000);
    expect(store.get().conflict).toEqual({ overlapping: [place('heading')] });
    expect(heading(server.head.document)).toBe('theirs');
  });

  it('is asked about while it is under the pointer, and no longer once that is let go', async () => {
    const { server, store, types } = await asked();
    void store.reload();
    store.preview(op({ heading: 'since' }));
    await wait(LOADING + 100);
    expect(store.get().conflict).toEqual({ overlapping: [place('heading')] });
    expect(heading(store.get().doc)).toBe('since');
    store.preview(null);
    await wait(LOADING + 100);
    expect(store.get()).toMatchObject({ save: 'saved', conflict: null });
    expect(store.get().doc).toEqual(server.head.document);
    expect(types()).toEqual(['reloaded']);
  });

  it('is asked about when a proposal comes back with what others have saved', async () => {
    const { server, store } = open();
    void store.adopt(async () => {
      server.other(op({ heading: 'theirs' }));
      const { id, number, document } = server.other(op({ subheading: 'proposal' }), 'ai');
      await new Promise((ok) => setTimeout(ok, LOADING));
      return { revision: { id, number }, document, changed: true };
    });
    await wait(LOADING - 50);
    store.type('heading', op({ heading: 'since' }));
    await wait(2000);
    expect(store.get().conflict).toEqual({ overlapping: [place('heading')] });
    expect(heading(server.head.document)).toBe('theirs');
  });
});

describe('a connection that loses answers', { timeout: 2_000 }, () => {
  it('takes back on the server what may have arrived there', async () => {
    const { server, store, events } = open();
    server.after = [lost];
    store.commit(op({ heading: 'typed by mistake' }));
    await settle();
    expect(heading(server.head.document)).toBe('typed by mistake');
    void store.undo();
    await settle();
    expect(heading(store.get().doc)).toBe(heading(doc0));
    // Whoever leaves now has to wait: the server still holds the mistake
    expect(store.get().save).toBe('offline');
    expect(store.waiting).toBe(1);
    store.retry();
    expect(await store.flush()).toBe(true);
    expect(heading(server.head.document)).toBe(heading(doc0));
    expect(store.get()).toMatchObject({ save: 'saved', conflict: null });
    // The next change starts from the newest version
    store.commit(op({ heading: 'next' }));
    await settle();
    expect(heading(server.head.document)).toBe('next');
    expect(events).toEqual([]);
  });

  it('is up to date again after an undo when the change had never arrived', async () => {
    const { server, store, events } = open();
    server.before = [lost];
    store.commit(op({ heading: 'A' }));
    await settle();
    void store.undo();
    store.retry();
    await settle();
    expect(store.get()).toMatchObject({ save: 'saved', conflict: null });
    expect(store.waiting).toBe(0);
    expect(server.head.document).toEqual(doc0);
    expect(events).toEqual([]);
  });

  it('does again what may have been taken back', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }));
    await settle();
    server.after = [lost];
    void store.undo();
    await settle();
    expect(heading(server.head.document)).toBe(heading(doc0));
    void store.redo();
    store.retry();
    await settle();
    expect(store.get().save).toBe('saved');
    expect(heading(store.get().doc)).toBe('A');
    expect(server.head.document).toEqual(store.get().doc);
  });

  it('forgets a change that the server has certainly not taken', async () => {
    const { server, store } = open();
    // Signed out: that was an answer, so there is nothing to take back on the server
    server.before = [
      () => {
        throw new ApiError(401, 'unauthorized', 'login', null);
      },
    ];
    store.commit(op({ heading: 'A' }));
    await settle();
    expect(store.get().save).toBe('signedOut');
    void store.undo();
    // Nothing waits for the login any more
    expect(store.waiting).toBe(0);
    expect(store.get().save).toBe('saved');
    await settle();
    expect(server.head.number).toBe(1);
  });

  it('says that everything is saved when nothing waits any more', async () => {
    const { server, store } = open();
    server.other(op({ heading: 'theirs' }));
    server.before = [() => {}, lost];
    store.commit(op({ subheading: 'mine' }));
    await settle();
    expect(store.get().save).toBe('offline');
    // The server has refused it, so the undo leaves nothing to send
    void store.undo();
    expect(store.waiting).toBe(0);
    expect(store.get().save).toBe('saved');
  });

  it('tries again when it cannot find out whether the change arrived', async () => {
    const { server, store, events } = open();
    server.after = [lost];
    store.commit(op({ heading: 'A' }));
    await settle();
    // The second attempt is refused, and the newest version cannot be loaded either
    server.before = [() => {}, lost];
    store.retry();
    await settle();
    expect(store.get()).toMatchObject({ save: 'offline', conflict: null });
    await vi.advanceTimersByTimeAsync(4000);
    expect(store.get().save).toBe('saved');
    expect(server.head.number).toBe(2);
    expect(events).toEqual([]);
  });

  it('finds its change under what others have saved since', async () => {
    const { server, store, events } = open();
    server.after = [lost];
    store.commit(op({ heading: 'A' }));
    await settle();
    server.other(op({ subheading: 'theirs' }));
    server.other(op({ subheading: 'theirs, again' }));
    store.commit(op({ heading: 'B' }));
    store.retry();
    await settle();
    // Only the second change meets what others saved, and at another place
    expect(store.get()).toMatchObject({ save: 'conflict', conflict: { overlapping: [] } });
    expect(store.waiting).toBe(1);
    await store.merge();
    expect(heading(server.head.document)).toBe('B');
    expect(sub(server.head.document)).toBe('theirs, again');
    expect(server.revs.filter((r) => r.source === 'manual')).toHaveLength(4);
    expect(events.map((e) => e.type)).toEqual(['merged']);
  });

  it('asks nothing about a change that never arrived and was undone', async () => {
    const { server, store, events } = open();
    server.before = [lost];
    store.commit(op({ heading: 'A' }));
    await settle();
    void store.undo();
    server.other(op({ heading: 'theirs' }));
    store.retry();
    await settle();
    expect(store.get()).toMatchObject({ save: 'saved', conflict: null });
    expect(store.waiting).toBe(0);
    expect(heading(server.head.document)).toBe('theirs');
    expect(events).toEqual([]);
  });

  it('knows its own change when an AI run ends', async () => {
    const { server, store, types } = open();
    server.after = [lost];
    const section = createSection('text');
    store.commit([{ op: 'add_section', pageId: home.id, section } as EditOp]);
    await settle();
    const ai = server.other(op({ heading: 'AI' }), 'ai');
    await store.pull(ai.id);
    await settle();
    expect(types()).toEqual([]);
    expect(store.get()).toMatchObject({ save: 'saved', head: { number: 3 } });
    void store.undo();
    await settle();
    void store.undo();
    await settle();
    expect(server.head.document).toEqual(doc0);
  });
});

describe('a studio that is left and opened again', { timeout: 2_000 }, () => {
  it('goes on saving, also when the connection has to come back first', async () => {
    const { server, store, events } = open();
    const deaf = store.hear((e) => events.push(e));
    server.before.push(lost);
    store.type('heading', op({ heading: 'A' }));
    // The screen goes away
    store.finish();
    deaf();
    await settle();
    expect(store.get().save).toBe('offline');
    await vi.advanceTimersByTimeAsync(2000);
    expect(heading(server.head.document)).toBe('A');
    expect(store.waiting).toBe(0);
  });

  it('keeps its changes when the page comes back as it was before them', async () => {
    const { server, store } = open();
    const before = draftOf(server.head);
    store.commit(op({ heading: 'A' }));
    await settle();
    store.meet(before);
    expect(heading(store.get().doc)).toBe('A');
    expect(store.get().canUndo).toBe(true);
    await store.undo();
    await settle();
    expect(heading(server.head.document)).toBe(heading(doc0));
  });

  it('takes a newer draft that comes with the page', async () => {
    const { server, store } = open();
    store.commit(op({ subheading: 'mine' }));
    await settle();
    server.other(op({ heading: 'theirs' }));
    store.meet(draftOf(server.head));
    expect(heading(store.get().doc)).toBe('theirs');
    expect(store.get()).toMatchObject({ head: { number: 3 }, save: 'saved', canUndo: false });
    store.commit(op({ heading: 'next' }));
    await settle();
    expect(store.get().save).toBe('saved');
    expect(sub(server.head.document)).toBe('mine');
  });

  it('puts what waits first, and lets the person decide', async () => {
    const { server, store } = open();
    server.before.push(lost);
    store.commit(op({ heading: 'mine' }));
    await settle();
    server.other(op({ heading: 'theirs' }));
    store.meet(draftOf(server.head));
    await store.catchUp();
    expect(heading(store.get().doc)).toBe('mine');
    expect(store.waiting).toBe(1);
    store.retry();
    await settle();
    expect(store.get().save).toBe('conflict');
  });

  it('looks for what was saved elsewhere in the meantime', async () => {
    const { server, store, events } = open();
    await store.catchUp();
    expect(server.calls).toEqual([]);
    server.other(op({ heading: 'theirs' }), 'ai');
    await store.catchUp();
    await settle();
    expect(heading(store.get().doc)).toBe('theirs');
    expect(store.get().head.number).toBe(2);
    // It was there before this visit, but undo reaches it as after a reload
    expect(store.get().canUndo).toBe(true);
    expect(events).toEqual([]);
  });

  it('does not write over a change made while it was looking', async () => {
    const { server, store } = open();
    server.other(op({ heading: 'theirs' }));
    const looking = store.catchUp();
    store.commit(op({ subheading: 'mine' }));
    await looking;
    await settle();
    expect(sub(store.get().doc)).toBe('mine');
    expect(store.get().save).toBe('conflict');
  });

  it('stays as it is without a connection', async () => {
    const { server, store, events } = open();
    server.other(op({ heading: 'theirs' }));
    server.before.push(lost);
    await store.catchUp();
    expect(heading(store.get().doc)).toBe(heading(doc0));
    expect(store.get().save).toBe('saved');
    expect(events).toEqual([]);
  });

  it('gives up what could not be saved, and nothing of it is sent later', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'saved' }));
    await settle();
    server.before.push(lost);
    store.commit(op({ heading: 'lost' }));
    store.commit(op({ subheading: 'lost' }));
    await settle();
    expect(store.waiting).toBe(2);
    store.discard();
    expect(store.waiting).toBe(0);
    expect(heading(store.get().doc)).toBe('saved');
    expect(store.get().save).toBe('saved');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(heading(server.head.document)).toBe('saved');
    expect(server.revs).toHaveLength(2);
  });

  it('gives up a conflict too', async () => {
    const { server, store } = open();
    server.other(op({ heading: 'theirs' }));
    store.commit(op({ heading: 'mine' }));
    await settle();
    expect(store.get().save).toBe('conflict');
    store.discard();
    expect(store.get()).toMatchObject({ save: 'saved', conflict: null });
    await store.catchUp();
    expect(heading(store.get().doc)).toBe('theirs');
  });

  it('agrees with the server when a change arrives that was given up on its way', async () => {
    const { server, store } = open();
    store.commit(op({ heading: 'A' }));
    store.discard();
    expect(heading(store.get().doc)).toBe(heading(doc0));
    await settle();
    expect(heading(server.head.document)).toBe('A');
    expect(heading(store.get().doc)).toBe('A');
    expect(store.get()).toMatchObject({ save: 'saved', head: { number: 2 } });
  });

  it('counts what the server refused, so that nobody leaves without the message', async () => {
    const { server, store, types } = open();
    server.before.push(() => {
      throw new ApiError(403, 'brand_locked', 'locked', null);
    });
    store.commit(op({ heading: 'A' }));
    await settle();
    expect(store.refusals).toBe(1);
    expect(types()).toEqual(['refused']);
  });
});

/** Random numbers that are the same in every run. */
function dice(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number) => next() < p,
    upTo: (n: number) => Math.floor(next() * n),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!,
  };
}

describe('random sessions', () => {
  const NOTES = 'sec_notes00001';
  const LIST = 'sec_list000001';
  const base = applyOps(doc0, [
    {
      op: 'add_section',
      pageId: home.id,
      section: { id: NOTES, type: 'text', props: { heading: 'notes', body: 'body' } },
    },
    {
      op: 'add_section',
      pageId: home.id,
      section: {
        id: LIST,
        type: 'features',
        props: { heading: 'list', items: [{ id: 'itm_first00001', title: 'first', body: '' }] },
      },
    },
  ]).document;

  /** Every text that somebody wrote in a session (`A12`, `B3`), with the place where it stands. */
  function texts(d: SiteDocument): [place: Target, text: string][] {
    const out: [Target, string][] = [];
    const walk = (at: Target, v: unknown): void => {
      if (typeof v === 'string') {
        if (/^[AB]\d+$/.test(v)) out.push([at, v]);
      } else if (Array.isArray(v)) v.forEach((x) => walk(at, x));
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) walk(at.includes('.') ? at : `${at}.${k}`, x);
    };
    for (const s of d.pages[0]!.sections) walk(`section:${s.id}#props`, s.props);
    return out;
  }

  class Person {
    /** The texts of others this person has seen, or was asked about. Only those may be written over. */
    readonly knows = new Set<string>();
    readonly events: EditorEvent[] = [];
    readonly store: EditorStore;
    questions = 0;
    /** The places named by the question that is being answered right now. */
    private named: Target[] = [];
    private written = 0;

    constructor(
      readonly name: 'A' | 'B',
      private readonly server: FakeServer,
      private readonly d: ReturnType<typeof dice>,
      /** How often a request, or its answer, gets lost. */
      private readonly loses: number,
      private readonly alone: boolean,
      private readonly harm: (what: string) => void,
    ) {
      this.store = new EditorStore(this.wire(), draftOf(server.head));
      this.store.hear((e) => this.events.push(e));
      this.look();
      this.store.subscribe(() => this.look());
    }

    private look() {
      const { doc, settled, save, head } = this.store.get();
      // What is being typed hides the text below it
      for (const [, text] of texts(doc)) this.knows.add(text);
      if (save === 'saved' && !deepEqual(settled, this.server.revs[head.number - 1]!.document))
        this.harm(`${this.name} reads "saved" and sees something else than version ${head.number}`);
    }

    /** The connection: slow, and it loses requests and answers. */
    private wire(): EditorApi {
      const { server, d } = this;
      const via =
        <A extends unknown[], R>(call: (...a: A) => Promise<R>, watch?: () => () => void) =>
        async (...a: A): Promise<R> => {
          await new Promise((ok) => setTimeout(ok, d.upTo(300)));
          if (d.chance(this.loses)) lost();
          const done = watch?.();
          const r = await call(...a);
          done?.();
          await new Promise((ok) => setTimeout(ok, d.upTo(300)));
          if (d.chance(this.loses)) lost();
          return r;
        };
      /** Whose work goes with a change, and whether this person could know. */
      const watch = () => {
        const before = texts(server.head.document);
        return () => {
          const left = new Set(texts(server.head.document).map(([, text]) => text));
          for (const [at, text] of before)
            if (!left.has(text) && !text.startsWith(this.name) && !this.knows.has(text))
              this.harm(`${this.name} wrote over ${text} at ${at} unasked`);
        };
      };
      /** What somebody takes back or restores is their own choice, with every text that comes back by it. */
      const watchOwn = () => {
        const done = watch();
        return () => {
          done();
          for (const [, text] of texts(server.head.document)) this.knows.add(text);
        };
      };
      /** With the answer to a question, the changes go on top of the version that is loaded now. */
      const draft = () => {
        const { named } = this;
        return via(server.draft, () => {
          for (const [at, text] of texts(server.head.document))
            if (overlappingTargets([at], named).length) this.knows.add(text);
          return () => {};
        })();
      };
      return {
        edit: via(server.edit, watch),
        undo: via(server.undo, watchOwn),
        restore: via(server.restore, watchOwn),
        draft,
        revisions: via(server.revisions),
        document: via(server.document),
      };
    }

    private write(): EditOp[] {
      const { d } = this;
      const text = `${this.name}${++this.written}`;
      const { sections } = this.store.latest().pages[0]!;
      const update = (sectionId: string, props: object): EditOp[] => [
        { op: 'update_section', pageId: home.id, sectionId, changes: { props } } as EditOp,
      ];
      const list = sections.find((s) => s.id === LIST);
      if (list?.type === 'features' && d.chance(0.4)) {
        const { items } = list.props;
        const item = { id: `itm_${this.name.toLowerCase()}${1000000 + this.written}`, title: text };
        if (d.chance(0.5) || !items.length)
          return update(LIST, { items: [...items, { ...item, body: '' }].slice(-20) });
        const at = d.upTo(items.length);
        return update(LIST, {
          items: items.map((it, i) => (i === at ? { ...it, title: text } : it)),
        });
      }
      if (d.chance(0.12)) {
        const id = `sec_${this.name.toLowerCase()}${1000000 + this.written}`;
        const section = { id, type: 'text', props: { heading: text, body: '' } };
        return [{ op: 'add_section', pageId: home.id, section, index: 1 } as EditOp];
      }
      const other = d.pick(sections);
      if (d.chance(0.1) && other.id !== hero.id)
        return [{ op: 'remove_section', pageId: home.id, sectionId: other.id }];
      if (d.chance(0.5)) return update(hero.id, { [d.pick(['heading', 'subheading'])]: text });
      return update(other.id, { heading: text });
    }

    act() {
      const { d, store } = this;
      const { save, conflict } = store.get();
      if (conflict && d.chance(0.5)) {
        this.questions++;
        if (d.chance(0.25)) return void store.reload();
        this.named = conflict.overlapping ?? [];
        void store.merge();
        this.named = [];
        return;
      }
      if (save === 'offline' && d.chance(0.3)) return store.retry();
      const what = d.upTo(100);
      if (what < 45) return void store.commit(this.write());
      if (what < 60) return void store.type(d.pick(['a', 'b']), this.write());
      if (what < 80) return void store.undo();
      // Steps of the server do not wait to be sent again. Lost answers to them can end in a question
      if (what < 90 || this.alone) return void store.redo();
      if (what < 93) return void store.restoreRevision(d.pick(this.server.revs));
      if (what < 95) return void store.undoRevision(d.pick(this.server.revs));
    }

    /** Until everything is saved. A question that comes up now is answered with the version of the others. */
    async end() {
      const { store } = this;
      for (let i = 0; i < 40; i++) {
        store.finish();
        if (store.get().save === 'conflict') void store.reload();
        else if (store.get().save === 'offline') store.retry();
        await vi.advanceTimersByTimeAsync(3000);
        if (store.get().save === 'saved') return;
      }
    }
  }

  async function session(seed: number, names: ('A' | 'B')[], loses: number, steps: number) {
    const d = dice(seed);
    const server = new FakeServer(base);
    const harm: string[] = [];
    const people = names.map(
      (n) => new Person(n, server, d, loses, names.length === 1, (what) => harm.push(what)),
    );
    for (let i = 0; i < steps; i++) {
      d.pick(people).act();
      await vi.advanceTimersByTimeAsync(d.pick([0, 20, 200, 700, 1500, 4000]));
    }
    for (const p of people) await p.end();
    for (const p of people) {
      expect(p.store.get(), `session ${seed}`).toMatchObject({ save: 'saved', conflict: null });
      expect(p.store.waiting, `session ${seed}`).toBe(0);
    }
    return { harm, people, server };
  }

  it('never writes over the work of another person unasked', { timeout: 60_000 }, async () => {
    let questions = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const { harm, people } = await session(seed, ['A', 'B'], seed % 2 ? 0.1 : 0, 24);
      expect(harm, `session ${seed}`).toEqual([]);
      questions += people.reduce((n, p) => n + p.questions, 0);
    }
    // Otherwise the sessions prove nothing
    expect(questions).toBeGreaterThan(300);
  });

  it('asks a person alone on a bad connection nothing', { timeout: 60_000 }, async () => {
    for (let seed = 1; seed <= 200; seed++) {
      const { harm, people, server } = await session(seed, ['A'], 0.25, 24);
      const [alone] = people as [Person];
      expect(harm, `session ${seed}`).toEqual([]);
      expect(alone.questions, `session ${seed}`).toBe(0);
      expect(alone.store.get().doc, `session ${seed}`).toEqual(server.head.document);
    }
  });
});

describe('share', () => {
  it('keeps the parts that did not change', () => {
    const next = applyOps(doc0, op({ heading: 'A' })).document;
    expect(next.pages[0]).not.toBe(doc0.pages[0]);
    const shared = share(doc0, next);
    expect(shared).toEqual(next);
    expect(shared.theme).toBe(doc0.theme);
    expect(shared.pages[0]!.sections[0]).not.toBe(doc0.pages[0]!.sections[0]);
    for (let i = 1; i < doc0.pages[0]!.sections.length; i++)
      expect(shared.pages[0]!.sections[i]).toBe(doc0.pages[0]!.sections[i]);
    expect(share(doc0, structuredClone(doc0))).toBe(doc0);
  });

  it('follows list entries by their ID', () => {
    const a = { id: 'a', v: 1 };
    const b = { id: 'b', v: 2 };
    const c = { id: 'c', v: 3 };
    const next = share([a, b, c], [{ ...b }, { ...a }, { ...c, v: 4 }]);
    expect(next[0]).toBe(b);
    expect(next[1]).toBe(a);
    expect(next[2]).toEqual({ id: 'c', v: 4 });
  });

  it('notices removed keys and entries', () => {
    const prev = { a: 1, b: 2 } as Record<string, number>;
    expect(share(prev, { a: 1 })).toEqual({ a: 1 });
    expect(share([1, 2], [1])).toEqual([1]);
    expect(share({ a: undefined } as object, {})).toEqual({});
  });
});
