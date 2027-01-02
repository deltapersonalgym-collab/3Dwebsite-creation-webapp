import { uuid } from '@/lib/uuid';
import type { Watched } from '../backend';
import type { WorkStore } from './kept-works';
import { Moved, type LocalRevision, type Shelf } from './local-editor';
import type { LocalFile } from './local-files';
import type { Work } from './work';

/** Whether the work is stored in this browser by now, or cannot be. */
export type Keeping = 'idle' | 'kept' | 'failed';

/**
 * Stores a work in this browser while it changes. If that does not work, it goes on in memory, and
 * the next change tries again with all of it.
 */
export class Keeper implements Shelf, Watched<Keeping> {
  private state: Keeping;
  /** What is stored lacks something. */
  private behind: boolean;
  private readonly listeners = new Set<() => void>();
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    readonly work: Work,
    private readonly o: {
      store: WorkStore;
      /** All of it is stored already. */
      stored: boolean;
      /**
       * Whether the visitor has done anything yet. What the page around does by itself is not
       * theirs, and is not stored.
       */
      own(): boolean;
      /** Another window has added files to this work. */
      found(files: LocalFile[]): void;
    },
  ) {
    this.state = o.stored ? 'kept' : 'idle';
    this.behind = !o.stored;
  }

  readonly get = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private set(state: Keeping) {
    if (state === this.state) return;
    this.state = state;
    this.listeners.forEach((l) => l());
  }

  /** Whether it differs from how it began. */
  get changed() {
    return this.work.log.length > 1 || this.work.files.length > 0;
  }

  readonly add = (log: LocalRevision[]) =>
    this.inTurn(async () => {
      const next = { ...this.work, log };
      const moved = await this.store(next, () => this.o.store.append(next));
      if (moved) throw new Moved();
      this.work.log = log;
    });

  readonly read = () =>
    this.inTurn(async () => {
      const kept = await this.o.store.read(this.work.id).catch(() => null);
      if (!kept) return null;
      this.work.log = kept.log;
      const known = new Set(this.work.files.map((f) => f.id));
      this.o.found(kept.files.filter((f) => !known.has(f.id)));
      return kept.log;
    });

  /** For a file that has just been put among those of the work. */
  readonly addFile = (file: LocalFile) =>
    this.inTurn(async () => {
      await this.store(this.work, () => this.o.store.addFile(this.work.id, file));
    });

  /** Stores the work as it is, also if nothing was changed. False if this browser cannot. */
  readonly keep = () =>
    this.inTurn(async () => {
      if (this.behind) await this.storeAll(this.work);
      return !this.behind;
    });

  readonly forget = () =>
    this.inTurn(async () => {
      await this.o.store.drop(this.work.id);
      this.behind = true;
      this.set('idle');
    });

  /** `part` stores what is new. True if another window has gone on with the work. */
  private async store(work: Work, part: () => Promise<'ok' | 'moved' | 'gone'>) {
    if (this.behind && !this.o.own()) return false;
    const result = this.behind ? 'gone' : await this.attempt(part);
    if (result === 'gone') await this.storeAll(work);
    return result === 'moved';
  }

  private async storeAll(work: Work) {
    if ((await this.attempt(() => this.o.store.write(work))) !== 'moved') return;
    // Another window went on with it before all of this was stored. Both stay, as two works
    this.work.id = work.id = uuid();
    await this.attempt(() => this.o.store.write(work));
  }

  private async attempt<T extends string>(work: () => Promise<T>): Promise<T | null> {
    try {
      const result = await work();
      if (result === 'ok') {
        this.behind = false;
        this.set('kept');
      }
      return result;
    } catch {
      this.behind = true;
      this.set('failed');
      return null;
    }
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = this.last.then(work);
    this.last = run.catch(() => undefined);
    return run;
  }
}
