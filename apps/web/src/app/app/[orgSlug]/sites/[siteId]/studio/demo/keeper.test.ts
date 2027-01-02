import { createStarterDocument, type EditOp } from '@mirai/site-schema';
import { describe, expect, it, vi } from 'vitest';
import { Keeper, type Keeping } from './keeper';
import type { WorkStore } from './kept-works';
import { firstRevision, LocalEditor, Moved, type LocalRevision } from './local-editor';
import type { LocalFile } from './local-files';
import { newWork, type Work } from './work';

/** Behaves like the one in IndexedDB. */
function memory() {
  const works = new Map<string, Work>();
  const calls: string[] = [];
  const state = { broken: false };
  const call = (name: string) => {
    calls.push(name);
    if (state.broken) throw new Error('QuotaExceededError');
  };
  const head = (w: Work) => w.log.at(-1)!.id;
  const store: WorkStore = {
    list: async () =>
      [...works.values()].map((w) => ({
        id: w.id,
        template: w.template,
        lang: w.lang,
        savedAt: 0,
        head: head(w),
      })),
    read: async (id) => {
      call('read');
      return structuredClone(works.get(id) ?? null);
    },
    write: async (work) => {
      call('write');
      const kept = works.get(work.id);
      if (kept && !work.log.some((r) => r.id === head(kept))) return 'moved';
      works.set(work.id, structuredClone(work));
      return 'ok';
    },
    append: async (work) => {
      call('append');
      const kept = works.get(work.id);
      if (!kept) return 'gone';
      if (head(kept) !== work.log.at(-2)!.id) return 'moved';
      kept.log = structuredClone(work.log);
      return 'ok';
    },
    addFile: async (id, file) => {
      call('addFile');
      const kept = works.get(id);
      if (!kept) return 'gone';
      kept.files.unshift(file);
      return 'ok';
    },
    drop: async (id) => {
      call('drop');
      works.delete(id);
    },
  };
  return { store, works, calls, state };
}

const work = () =>
  newWork({
    template: 'launch',
    lang: 'ja',
    document: createStarterDocument({ name: 'Test' }),
    summary: 'created',
  });
const next = (log: LocalRevision[]): LocalRevision[] => [
  ...log,
  {
    ...firstRevision(log.at(-1)!.document, 'changed'),
    number: log.at(-1)!.number + 1,
    parentId: log.at(-1)!.id,
  },
];
const file = (id: string): LocalFile => ({
  id,
  name: `${id}.png`,
  kind: 'image',
  contentType: 'image/png',
  blob: new Blob([id]),
  width: 1,
  height: 1,
  details: null,
  addedAt: 1,
});

function start(kept: ReturnType<typeof memory>, mine: Work, o: { stored?: boolean } = {}) {
  const own = { current: true };
  const found = vi.fn();
  const keeper = new Keeper(mine, {
    store: kept.store,
    stored: o.stored ?? false,
    own: () => own.current,
    found,
  });
  const states: Keeping[] = [];
  keeper.subscribe(() => states.push(keeper.get()));
  return { keeper, own, found, states, change: () => keeper.add(next(mine.log)) };
}

describe('keeping a work in the browser', () => {
  it('stores nothing before the first change, then all of it, then only what is new', async () => {
    const kept = memory();
    const mine = work();
    const { keeper, states, change } = start(kept, mine);
    expect([keeper.get(), keeper.changed, kept.calls]).toEqual(['idle', false, []]);
    await change();
    await change();
    expect(kept.calls).toEqual(['write', 'append']);
    expect(states).toEqual(['kept']);
    expect(kept.works.get(mine.id)!.log.map((r) => r.number)).toEqual([1, 2, 3]);
    mine.files.unshift(file('a'));
    await keeper.addFile(mine.files[0]!);
    expect(kept.works.get(mine.id)!.files.map((f) => f.id)).toEqual(['a']);
  });

  it('leaves what the page around does by itself alone, until it is asked to keep it', async () => {
    const kept = memory();
    const mine = work();
    const { keeper, own, change } = start(kept, mine);
    own.current = false;
    await change();
    expect([keeper.get(), keeper.changed, kept.calls]).toEqual(['idle', true, []]);
    expect(await keeper.keep()).toBe(true);
    expect(kept.works.get(mine.id)!.log).toHaveLength(2);
    // From then on it is a work like any other
    await change();
    expect(kept.works.get(mine.id)!.log).toHaveLength(3);
  });

  it('goes on in memory when the browser has no room, and stores all of it later', async () => {
    const kept = memory();
    const mine = work();
    const { keeper, states, change } = start(kept, mine);
    await change();
    kept.state.broken = true;
    await change();
    expect(keeper.get()).toBe('failed');
    expect(await keeper.keep()).toBe(false);
    expect(mine.log).toHaveLength(3);
    kept.state.broken = false;
    await change();
    expect(states).toEqual(['kept', 'failed', 'kept']);
    expect(kept.works.get(mine.id)!.log.map((r) => r.number)).toEqual([1, 2, 3, 4]);
  });

  it('notices another window, and takes over what it did', async () => {
    const kept = memory();
    const mine = work();
    const first = start(kept, mine);
    await first.change();
    const second = start(kept, structuredClone(mine), { stored: true });
    const picture = file('b');
    second.keeper.work.files.unshift(picture);
    await second.keeper.addFile(picture);
    await second.change();
    await expect(first.change()).rejects.toBeInstanceOf(Moved);
    const log = await first.keeper.read();
    expect(log!.at(-1)!.id).toBe(second.keeper.work.log.at(-1)!.id);
    expect(first.found.mock.calls[0]![0].map((f: LocalFile) => f.id)).toEqual(['b']);
    await first.change();
    expect(kept.works.get(mine.id)!.log.map((r) => r.number)).toEqual([1, 2, 3, 4]);
  });

  it('keeps both when another window went on while this one could not store', async () => {
    const kept = memory();
    const mine = work();
    const first = start(kept, mine);
    await first.change();
    const second = start(kept, structuredClone(mine), { stored: true });
    kept.state.broken = true;
    await first.change();
    kept.state.broken = false;
    await second.change();
    await first.change();
    expect(kept.works.size).toBe(2);
    expect(mine.id).not.toBe(second.keeper.work.id);
    expect(kept.works.get(mine.id)!.log.map((r) => r.id)).toEqual(mine.log.map((r) => r.id));
    expect(kept.works.get(second.keeper.work.id)!.log).toHaveLength(3);
  });

  it('stores a work again that was deleted elsewhere while somebody goes on with it', async () => {
    const kept = memory();
    const mine = work();
    const { change } = start(kept, mine);
    await change();
    kept.works.clear();
    await change();
    expect(kept.calls).toEqual(['write', 'append', 'write']);
    expect(kept.works.get(mine.id)!.log).toHaveLength(3);
  });

  it('forgets', async () => {
    const kept = memory();
    const { keeper, change } = start(kept, work());
    await change();
    await keeper.forget();
    expect([keeper.get(), kept.works.size]).toEqual(['idle', 0]);
  });

  it('gives two windows one row of revisions', async () => {
    const kept = memory();
    const mine = work();
    const editor = (w: Work, stored: boolean) =>
      new LocalEditor(w.log, words, start(kept, w, { stored }).keeper);
    const name = (value: string): EditOp[] => [{ op: 'update_meta', changes: { name: value } }];
    const a = editor(mine, false);
    const one = await a.edit({ baseRevisionId: a.head.id, ops: name('A') });
    const b = editor((await kept.store.read(mine.id))!, true);
    await b.edit({ baseRevisionId: b.head.id, ops: name('B') });
    await expect(a.edit({ baseRevisionId: one.revision.id, ops: name('C') })).rejects.toMatchObject(
      {
        status: 409,
        code: 'revision_conflict',
        details: { overlappingTargets: ['meta#name'] },
      },
    );
    const { revision, document } = await a.draft();
    expect([revision.number, document.meta.name]).toEqual([3, 'B']);
    const last = await a.edit({ baseRevisionId: revision.id, ops: name('C') });
    expect(last.revision.number).toBe(4);
  });
});

const words = {
  changes: () => 'changed',
  undo: String,
  restore: String,
  error: (code: string) => code,
};
