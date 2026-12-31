import {
  applyOps,
  changedTargets,
  clashingTargets,
  deepEqual,
  type EditOp,
  type SiteDocument,
  type Target,
} from '@mirai/site-schema';
import { ApiError } from '@/lib/api-client';
import type { DraftPayload, EditResponse, RevisionMeta } from '../studio-types';
import { share } from './share';

/**
 * The editing state of one site, without React.
 *
 * A change is applied to the document in memory and drawn at once. Saving follows in the background,
 * one change after the other: one finished action is one change, and one change is one revision.
 * Undo and redo answer at once too. The server is told afterwards, so that they survive a reload.
 *
 * Lost connections never lose work: changes wait here and are sent again. When somebody else saved
 * in between, saving stops and the person decides (R02). Work of others is only ever written over at
 * the places this question has named.
 */

export interface EditorApi {
  edit(body: { baseRevisionId: string; ops: EditOp[]; summary?: string }): Promise<EditResponse>;
  undo(id: string, body: { baseRevisionId: string; force?: boolean }): Promise<EditResponse>;
  restore(id: string, body: { baseRevisionId: string }): Promise<EditResponse>;
  draft(): Promise<DraftPayload>;
  /** Newest first. Only those with a smaller number than `before`, if there is one. */
  revisions(before?: number): Promise<RevisionMeta[]>;
  document(revisionId: string): Promise<SiteDocument>;
}

export type SaveState = 'saved' | 'saving' | 'offline' | 'signedOut' | 'conflict';

export interface EditorState {
  /** What the canvas draws: the document with the running gesture. */
  doc: SiteDocument;
  /** The document without the running gesture. */
  settled: SiteDocument;
  /** Newest revision the server confirmed. */
  head: { id: string; number: number };
  save: SaveState;
  savedAt: number | null;
  /** Places both sides changed. Empty when the changes do not touch each other, null when nobody knows. */
  conflict: { overlapping: Target[] | null } | null;
  canUndo: boolean;
  canRedo: boolean;
  revisions: RevisionMeta[];
}

export type EditorEvent =
  /** The change breaks a rule of the document. Nothing happened. */
  | { type: 'invalid'; error: unknown }
  /** The server refused the change, and it was taken back. */
  | { type: 'refused'; message: string; error: unknown }
  | { type: 'merged' }
  /** Some of the changes no longer had a place in what the others saved. */
  | { type: 'mergedPartly' }
  | { type: 'reloaded'; number: number }
  | { type: 'undone'; number: number }
  | { type: 'restored'; number: number }
  | { type: 'nothingToUndo' }
  /** The server has to act on the saved document, but not everything is saved. */
  | { type: 'unsaved' }
  /** Later revisions changed the same place. `force` takes the change back anyway. */
  | { type: 'undoOverlap'; message: string; force: () => void };

export type Head = { id: string; number: number };
type Version = Pick<DraftPayload, 'revision' | 'document'>;
/** What the server answers after making a revision. */
export interface Made extends Version {
  changed: boolean;
}

/** A change made on this screen. */
interface Local {
  kind: 'local';
  ops: EditOp[];
  inverse: EditOp[];
  summary?: string;
  /** The revision that holds it, once the server has it. */
  saved?: Head;
}
/** A revision made by the server (AI, undo from the history). Taken back there as well. */
interface Remote {
  kind: 'remote';
  revision: Head;
}
/** A restored revision. Taken back by restoring the one before. */
interface Restored {
  kind: 'restored';
  before: Head;
  target: Head;
}
type Step = Local | Remote | Restored;

interface Job {
  kind: 'edit' | 'undo';
  step: Local;
  /** The places it changes. */
  targets: Target[];
  /** The server may have it: it is on its way, or the answer got lost. */
  sent: boolean;
  attempts: number;
}

type Fate = 'retry' | 'conflict' | 'signedOut' | 'refused';
function fateOf(e: unknown): Fate {
  if (!(e instanceof ApiError)) return 'retry';
  if (e.code === 'revision_conflict') return 'conflict';
  if (e.status === 401) return 'signedOut';
  if (e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500) return 'retry';
  return 'refused';
}
const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const RETRY_AFTER = [2000, 4000, 8000, 15000, 30000];
/** A burst of typing or key presses ends after this pause. */
const BURST_PAUSE = 800;
/** Nobody has read a question that changed so shortly ago: the button was pressed for the one before. */
const READING = 500;

export class EditorStore {
  private state: EditorState;
  private listeners = new Set<() => void>();
  private confirmed: { doc: SiteDocument; head: Head };
  private local: SiteDocument;
  private queue: Job[] = [];
  private past: Step[] = [];
  private future: Step[] = [];
  /** Change under the pointer or being typed, with its places and the document that shows it. */
  private gesture: {
    ops: EditOp[];
    targets: Target[];
    on: SiteDocument;
    doc: SiteDocument;
  } | null = null;
  private burst: { key: string; ops: EditOp[]; summary?: string; timer: Timer } | null = null;
  private running = false;
  /** The server is making a revision on its own, or one is being read. Changes wait until it is done. */
  private paused: 'making' | 'reading' | null = null;
  /** What redo had to offer when that began. The new revision ends it. */
  private stale = new Set<Step>();
  private halted: 'conflict' | 'signedOut' | null = null;
  /** What others have changed since the confirmed revision, while a conflict stands. Null: not known. */
  private theirs: Target[] | null = null;
  /** Until then an answer to the question does not count. */
  private deafUntil = 0;
  private retryTimer: Timer | null = null;
  private waiters: (() => void)[] = [];
  private emit: (event: EditorEvent) => void = () => {};
  /** Counts the changes that were taken back because the server refused them. */
  refusals = 0;
  /**
   * Texts the document does not take as they are, with the reason (held.ts). They stay here while
   * their field is not on the screen, until they fit or somebody gives them up.
   */
  readonly held = new Map<string, { text: string; error: unknown }>();

  constructor(
    private readonly api: EditorApi,
    initial: DraftPayload,
  ) {
    this.confirmed = { doc: initial.document, head: initial.revision };
    this.local = initial.document;
    this.state = {
      doc: initial.document,
      settled: initial.document,
      head: initial.revision,
      save: 'saved',
      savedAt: null,
      conflict: null,
      canUndo: false,
      canRedo: false,
      revisions: [],
    };
  }

  /* ---- reading ---- */

  readonly get = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  /** Who tells the person what happened. A store goes on when its screen is closed (open-stores.ts). */
  hear(emit: (event: EditorEvent) => void): () => void {
    this.emit = emit;
    return () => {
      if (this.emit === emit) this.emit = () => {};
    };
  }
  /** Changes the server does not have yet. One that has to be undone there as well is still one. */
  get waiting(): number {
    return new Set(this.queue.map((j) => j.step)).size + (this.burst ? 1 : 0);
  }
  /**
   * The newest document, to work a change out from. A running burst becomes a change of its own first:
   * a change worked out without it would write over it. The burst of `key` stays open, because its
   * next change takes the place of the one before.
   */
  latest(key?: string): SiteDocument {
    if (this.burst && this.burst.key !== key) this.finish();
    return this.local;
  }

  private publish(patch: Partial<EditorState> = {}) {
    this.state = {
      ...this.state,
      ...patch,
      doc: this.gesture?.doc ?? this.local,
      settled: this.local,
      head: this.confirmed.head,
      save: this.saveState(),
      conflict: this.question(),
      canUndo: this.past.length > 0 || !!this.older(patch.revisions ?? this.state.revisions),
      canRedo: this.future.length > 0,
    };
    this.listeners.forEach((l) => l());
  }

  private saveState(): SaveState {
    if (this.halted) return this.halted;
    if (this.retryTimer) return 'offline';
    return this.waiting || this.running || this.paused ? 'saving' : 'saved';
  }

  private setLocal(doc: SiteDocument) {
    this.local = share(this.local, doc);
    // The document changed under the gesture: put the gesture on the new one, if it still fits
    if (this.gesture && this.gesture.on !== this.local) this.show(this.gesture.ops);
  }

  private show(ops: EditOp[]): boolean {
    try {
      const { document, targets } = applyOps(this.local, ops);
      this.gesture = { ops, targets, on: this.local, doc: share(this.state.doc, document) };
      return true;
    } catch {
      if (this.gesture?.on !== this.local) this.gesture = null;
      return false;
    }
  }

  /* ---- editing ---- */

  /** Shows a change while a pointer is down. Pass null to take it away again. */
  preview(ops: EditOp[] | null): boolean {
    if (this.burst) this.finish();
    if (!ops) {
      if (this.gesture) this.cancel();
      return true;
    }
    if (!this.show(ops)) return false;
    this.publish();
    return true;
  }

  /** Applies a finished action and saves it as one revision. Returns whether it was possible. */
  commit(ops: EditOp[], summary?: string): boolean {
    if (this.burst) this.finish();
    this.gesture = null;
    let result;
    try {
      result = applyOps(this.local, ops);
    } catch (e) {
      this.goAhead();
      this.emit({ type: 'invalid', error: e });
      return false;
    }
    if (deepEqual(result.document, this.local)) {
      this.goAhead();
      return true;
    }
    const step: Local = { kind: 'local', ops, inverse: result.inverse, summary };
    this.setLocal(result.document);
    this.past.push(step);
    this.future = [];
    this.enqueue('edit', step, result.targets);
    this.publish();
    void this.drain();
    return true;
  }

  private enqueue(kind: Job['kind'], step: Local, targets: Target[]) {
    this.queue.push({ kind, step, targets, sent: false, attempts: 0 });
  }

  /**
   * Typing and repeated key presses: shown at once, saved as one change after a pause. Calls with
   * another key finish the burst before.
   */
  type(key: string, ops: EditOp[], summary?: string, pause = BURST_PAUSE): boolean {
    if (this.burst && this.burst.key !== key) this.finish();
    if (!this.show(ops)) return false;
    if (this.burst) clearTimeout(this.burst.timer);
    this.burst = { key, ops, summary, timer: setTimeout(() => this.finish(), pause) };
    this.publish();
    return true;
  }

  /** Saves a running burst now (Enter, leaving the field). */
  finish(): void {
    const b = this.burst;
    if (!b) return;
    clearTimeout(b.timer);
    this.burst = null;
    this.commit(b.ops, b.summary);
  }

  /** Gives up a text that is held back. */
  release(place: string): void {
    this.held.delete(place);
    this.publish();
  }

  /** Drops a running burst (Escape). */
  cancel(): void {
    if (this.burst) clearTimeout(this.burst.timer);
    this.burst = null;
    this.gesture = null;
    this.goAhead();
  }

  /** Undoes a running burst. The server never hears of it, and redo brings it back. */
  private withdraw(): void {
    const { ops, summary } = this.burst!;
    const { inverse } = applyOps(this.local, ops);
    this.future = [{ kind: 'local', ops, inverse, summary }];
    this.cancel();
  }

  private refuse(error: unknown) {
    this.emit({ type: 'refused', message: textOf(error), error });
  }

  /* ---- undo and redo ---- */

  /** Takes back the newest step there is when it is called. What is done after that stays. */
  async undo(): Promise<void> {
    if (this.burst) return this.withdraw();
    if (this.gesture) return this.cancel();
    while (this.paused === 'making' && !this.waits(this.past.at(-1))) {
      // The newest step is the one the server is making
      await this.settled();
      if (this.burst || this.gesture || this.waits(this.past.at(-1))) return;
    }
    const newest = this.past.at(-1);
    const untouched = () => this.past.at(-1) === newest;
    let step = newest;
    if (!step) {
      step = this.older(await this.latestRevisions());
      if (!untouched()) return;
    }
    if (!step) return this.emit({ type: 'nothingToUndo' });
    if (step.kind !== 'local')
      return this.takeBack(step, untouched, (back) => {
        // Something new ends redo, also when it came while the server was at work
        const redoable = untouched() && this.future.every((s) => this.stale.has(s));
        this.past = this.past.filter((s) => s !== step);
        if (redoable) this.future.push(back);
      });
    let result;
    try {
      result = applyOps(this.local, step.inverse);
    } catch (e) {
      return this.emit({ type: 'invalid', error: e });
    }
    this.past.pop();
    this.future.push(step);
    this.setLocal(result.document);
    const at = this.queue.findIndex((j) => j.kind === 'edit' && j.step === step && !j.sent);
    // A change that was never sent disappears. One the server has, or may have, is undone there.
    if (at >= 0) this.queue.splice(at, 1);
    else this.enqueue('undo', step, result.targets);
    this.goAhead();
  }

  async redo(): Promise<void> {
    // Only what was undone while the server is at work can come back at once
    const old = (s: Step | undefined) => !s || this.stale.has(s);
    while (this.paused === 'making' && old(this.future.at(-1))) await this.settled();
    if (this.burst) this.finish();
    const step = this.future.at(-1);
    if (!step) return;
    if (step.kind !== 'local') {
      const untouched = () => this.future.at(-1) === step;
      return this.takeBack(step, untouched, (again) => {
        this.future = this.future.filter((s) => s !== step);
        this.put(again);
      });
    }
    let result;
    try {
      result = applyOps(this.local, step.ops);
    } catch (e) {
      this.future = [];
      this.publish();
      return this.emit({ type: 'invalid', error: e });
    }
    this.future.pop();
    this.setLocal(result.document);
    const last = this.queue.at(-1);
    if (last?.kind === 'undo' && last.step === step && !last.sent) {
      this.queue.pop();
      this.past.push(step);
    } else {
      const again: Local = { ...step, inverse: result.inverse, saved: undefined };
      this.past.push(again);
      this.enqueue('edit', again, result.targets);
    }
    this.goAhead();
  }

  /** Goes on after something of one's own was taken back or done again. */
  private goAhead() {
    const conflict = this.halted === 'conflict';
    if (!this.queue.length && !conflict) {
      // Nothing waits for a connection or a login any more
      this.halted = null;
      this.stopTimer();
    }
    this.publish();
    // Nothing of one's own is left to protect
    if (!this.queue.length && !this.gesture && conflict) void this.reload();
    else void this.drain();
  }

  /** The newest step from before this screen was opened that is still in effect. */
  private older(list: RevisionMeta[]): Step | undefined {
    const byId = new Map(list.map((r) => [r.id, r]));
    // Undoing an undo brings a change back, so that revision counts as a change again
    const undoes = (r: RevisionMeta | undefined): boolean =>
      r?.source === 'undo' && !undoes(byId.get(r.undoOfRevisionId ?? ''));
    const i = list.findIndex((r) => !r.undone && !undoes(r));
    const r = list[i];
    if (r?.undoable) return { kind: 'remote', revision: r };
    const before = list[i + 1];
    if (r?.source === 'restore' && before) return { kind: 'restored', before, target: r };
    return undefined;
  }

  private async latestRevisions(): Promise<RevisionMeta[]> {
    return (await this.flush()) ? this.loadRevisions() : [];
  }

  /** Whether the server does not have this step yet. */
  private waits(step: Step | undefined): boolean {
    return this.queue.some((j) => j.step === step);
  }

  /**
   * Takes back a step the server made, if it is still `wanted` once everything is saved. `done` gets
   * the step that reverts this again.
   *
   * Steps are taken back newest first, so whatever came later at the same place is undone already.
   * The server cannot see that and would refuse, hence `force`.
   */
  private async takeBack(
    step: Remote | Restored,
    wanted: () => boolean,
    done: (back: Step) => void,
  ): Promise<void> {
    try {
      const r = await this.exclusive(
        (baseRevisionId) =>
          step.kind === 'remote'
            ? this.api.undo(step.revision.id, { baseRevisionId, force: true })
            : this.api.restore(step.before.id, { baseRevisionId }),
        ({ revision }) =>
          done(
            step.kind === 'remote'
              ? { kind: 'remote', revision }
              : { kind: 'restored', before: step.target, target: revision },
          ),
        wanted,
      );
      if (!r) return;
      if (step.kind === 'remote') this.emit({ type: 'undone', number: step.revision.number });
      else this.emit({ type: 'restored', number: step.before.number });
    } catch (e) {
      this.refuse(e);
    }
  }

  /* ---- revisions made by the server ---- */

  /**
   * Runs work that makes a revision on the server, on top of everything that is saved. Changes made
   * meanwhile wait and go on top of the result. `made` hears of it before anybody who waits goes on.
   * Returns null when saving is not possible now, or when the work is not `wanted` any more by then.
   */
  async exclusive<T extends Made>(
    work: (baseRevisionId: string) => Promise<T>,
    made: (r: T) => void = () => {},
    wanted: () => boolean = () => true,
  ): Promise<T | null> {
    // Several can wait for the same moment, so each has to look again
    while (!this.idle) {
      await this.settled();
      const saved = await this.flush();
      if (this.paused) continue;
      if (saved) break;
      this.emit({ type: 'unsaved' });
      return null;
    }
    if (!wanted()) return null;
    this.pause('making');
    try {
      const r = await work(this.confirmed.head.id);
      // A proposal goes on top of what others have saved in the meantime
      const others = r.revision.number > this.confirmed.head.number + (r.changed ? 1 : 0);
      if (others) this.join(r);
      else this.goOn(r);
      made(r);
      void this.loadRevisions();
      return r;
    } catch (e) {
      // If others were faster, or only the answer got lost, a second attempt needs the newest version
      void this.catchUp();
      throw e;
    } finally {
      this.paused = null;
      this.publish({ savedAt: Date.now() });
      this.wake();
      void this.drain();
    }
  }

  private pause(why: 'making' | 'reading') {
    this.paused = why;
    this.stale = new Set(this.future);
    this.publish();
  }

  private async settled(): Promise<void> {
    while (this.paused) await new Promise<void>((ok) => this.waiters.push(ok));
  }

  /** Takes over a revision the server made (an accepted AI proposal). Undo takes it back. */
  adopt<T extends Made>(work: (baseRevisionId: string) => Promise<T>): Promise<T | null> {
    return this.exclusive(work, ({ changed, revision }) => {
      if (changed) this.remember({ kind: 'remote', revision });
    });
  }

  /**
   * Takes in a revision that an AI run of this person has saved while they went on editing. What they
   * changed meanwhile goes on top. Returns false when the result cannot be read now.
   */
  async pull(revisionId: string): Promise<boolean> {
    while (this.paused) await this.settled();
    this.pause('reading');
    try {
      while (this.running) await new Promise<void>((ok) => this.waiters.push(ok));
      const latest = await this.api.draft();
      // The server answers, so nothing has to wait for the connection any more
      this.stopTimer();
      const { revision } = latest;
      // The run may have started from a change whose answer got lost
      if (this.queue[0]?.sent) await this.trace(this.queue[0], latest);
      if (revision.id === this.confirmed.head.id) return true;
      if (revision.id === revisionId && revision.number === this.confirmed.head.number + 1) {
        // The AI's revision is the only thing the waiting changes could have collided with
        this.goOn(latest);
        this.remember({ kind: 'remote', revision });
      } else this.join(latest);
      this.publish({ savedAt: Date.now() });
      return true;
    } catch (e) {
      this.refuse(e);
      return false;
    } finally {
      this.paused = null;
      this.publish();
      this.wake();
      if (!this.queue.length) void this.loadRevisions();
      void this.drain();
    }
  }

  private remember(step: Step) {
    this.put(step);
    this.future = this.future.filter((s) => !this.stale.has(s));
    this.publish();
  }

  /** Puts a step of the server under the changes made while it was at work. */
  private put(step: Step) {
    const at = this.past.findIndex((s) => this.waits(s));
    this.past.splice(at < 0 ? this.past.length : at, 0, step);
  }

  /** Undoes one revision from the history and keeps everything after it. */
  async undoRevision(rev: Head, force = false): Promise<void> {
    try {
      const r = await this.adopt((baseRevisionId) =>
        this.api.undo(rev.id, { baseRevisionId, force }),
      );
      if (!r) return;
      this.past = this.past.filter((s) => revisionOf(s)?.id !== rev.id);
      this.publish();
      this.emit({ type: 'undone', number: rev.number });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'undo_conflict' && !force)
        this.emit({
          type: 'undoOverlap',
          message: e.message,
          force: () => void this.undoRevision(rev, true),
        });
      else this.refuse(e);
    }
  }

  async restoreRevision(rev: Head): Promise<void> {
    let before = this.confirmed.head;
    try {
      const r = await this.exclusive(
        (baseRevisionId) => {
          before = this.confirmed.head;
          return this.api.restore(rev.id, { baseRevisionId });
        },
        ({ changed, revision }) => {
          if (changed) this.remember({ kind: 'restored', before, target: revision });
        },
      );
      if (r) this.emit({ type: 'restored', number: rev.number });
    } catch (e) {
      this.refuse(e);
    }
  }

  readonly loadRevisions = async (): Promise<RevisionMeta[]> => {
    try {
      const revisions = await this.api.revisions();
      this.publish({ revisions });
      return revisions;
    } catch {
      return this.state.revisions;
    }
  };

  /* ---- saving ---- */

  /** Waits until everything is saved. False when that is not possible now. */
  async flush(): Promise<boolean> {
    this.finish();
    void this.drain();
    while (this.queue.length || this.running) {
      if (this.halted || this.retryTimer || this.paused) return false;
      await new Promise<void>((ok) => this.waiters.push(ok));
    }
    return !this.halted;
  }

  /** Sends waiting changes now (the connection is back, the person pressed the button). */
  retry(): void {
    if (this.halted === 'signedOut') this.halted = null;
    this.resume();
  }

  /** Goes on saving. If there is nothing to save any more, that has to be shown as well. */
  private resume() {
    this.stopTimer();
    this.publish();
    void this.drain();
  }

  private stopTimer() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private wake() {
    this.waiters.splice(0).forEach((w) => w());
  }

  private async drain(): Promise<void> {
    if (this.running || this.paused || this.halted || this.retryTimer || !this.queue.length) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const job = this.queue[0]!;
        // The change it would undo never reached the server
        if (job.kind === 'undo' && !job.step.saved) {
          this.queue.shift();
          this.replay();
          continue;
        }
        const again = job.sent;
        job.sent = true;
        job.attempts++;
        if (this.state.save !== 'saving') this.publish();
        const baseRevisionId = this.confirmed.head.id;
        try {
          const r =
            job.kind === 'edit'
              ? await this.api.edit({
                  baseRevisionId,
                  ops: job.step.ops,
                  summary: job.step.summary,
                })
              : // Newest first, so later changes at the same place are undone already (see takeBack)
                await this.api.undo(job.step.saved!.id, { baseRevisionId, force: true });
          this.arrived(job, r);
        } catch (e) {
          // Given up while it was on its way
          if (this.queue[0] !== job) continue;
          if (await this.failed(job, e, again)) return;
        }
      }
      void this.loadRevisions();
    } finally {
      this.running = false;
      this.publish();
      this.wake();
      // A change may have arrived while the last one was being wrapped up
      void this.drain();
    }
  }

  private arrived(job: Job, r: EditResponse) {
    if (this.queue[0] === job) this.queue.shift();
    this.confirmed = { doc: r.document, head: r.revision };
    if (job.kind === 'edit') {
      if (r.changed) job.step.saved = r.revision;
      else this.forget(job.step);
    }
    // The server is right about the final document, but only once nothing is on its way any more
    if (this.queue.length === 0) this.setLocal(r.document);
    this.publish({ savedAt: Date.now() });
  }

  /** Returns true when saving has to stop. `again`: an earlier answer to this change got lost. */
  private async failed(job: Job, e: unknown, again: boolean): Promise<boolean> {
    let fate: Fate | null = fateOf(e);
    // The server has answered, so it did not take the change this time
    if (fate !== 'retry') job.sent = again;
    if (fate === 'conflict') fate = await this.collided(job);
    if (!fate) return false;
    if (fate === 'signedOut') this.halted = 'signedOut';
    if (fate === 'retry') {
      const wait = RETRY_AFTER[Math.min(job.attempts - 1, RETRY_AFTER.length - 1)]!;
      this.retryTimer = setTimeout(() => this.resume(), wait);
    }
    if (fate !== 'refused') return true;
    this.queue.shift();
    if (e instanceof ApiError && e.code === 'already_undone') {
      // Somebody else was faster, and nothing is left to do
      this.replay();
      return false;
    }
    if (job.kind === 'edit') {
      // An undo of it has nothing to undo any more
      this.queue = this.queue.filter((j) => j.step !== job.step);
      this.forget(job.step);
    } else {
      // The undo did not happen: the change is back, and so is the chance to undo it
      this.future = this.future.filter((s) => s !== job.step);
      this.past.push(job.step);
    }
    this.replay();
    this.refusals++;
    this.publish();
    this.refuse(e);
    return false;
  }

  /**
   * Others have saved before this change. Finds out what, and asks the person. Returns why saving
   * stops, or null if this change has nothing left to do and the next one can go.
   */
  private async collided(job: Job): Promise<Fate | null> {
    let latest: Version;
    try {
      latest = await this.api.draft();
      if (job.sent) await this.trace(job, latest);
    } catch (e) {
      if (this.queue[0] !== job) return null;
      const fate = fateOf(e);
      if (fate === 'signedOut' || fate === 'retry') return fate;
      // Whether this one is there cannot be found out yet, and is not for the person to decide
      if (job.sent) return 'retry';
      this.ask(null);
      return 'conflict';
    }
    // It is there after all, or was taken back in the meantime
    if (this.queue[0] !== job) return null;
    if (job.sent || latest.revision.number <= this.confirmed.head.number) return 'retry';
    if (this.queue[1]?.step === job.step) {
      // It never arrived, and its undo waits behind it
      this.queue.splice(0, 2);
      return null;
    }
    this.ask(changedTargets(this.confirmed.doc, latest.document));
    return 'conflict';
  }

  /**
   * The answer to this change got lost. If the server has it, it is the revision after the confirmed
   * one, because the server refuses it on any other. Others may have saved on top of it since.
   */
  private async trace(job: Job, latest: Version): Promise<void> {
    const number = this.confirmed.head.number + 1;
    if (latest.revision.number < number) return;
    let next: Version = latest;
    if (latest.revision.number > number) {
      const [revision] = await this.api.revisions(number + 1);
      if (revision) next = { revision, document: await this.api.document(revision.id) };
    }
    const ops = job.kind === 'edit' ? job.step.ops : job.step.inverse;
    if (deepEqual(applyOps(this.confirmed.doc, ops).document, next.document))
      this.arrived(job, { ...next, changes: [], changed: true });
    else job.sent = false;
  }

  private forget(step: Local) {
    this.past = this.past.filter((s) => s !== step);
    this.future = this.future.filter((s) => s !== step);
  }

  /** Rebuilds the local document from the confirmed one and everything that still waits. */
  private replay(): boolean {
    let doc = this.confirmed.doc;
    let complete = true;
    this.queue = this.queue.filter((job) => {
      try {
        const r = applyOps(doc, job.kind === 'edit' ? job.step.ops : job.step.inverse);
        if (job.kind === 'edit') job.step.inverse = r.inverse;
        job.targets = r.targets;
        doc = r.document;
        return true;
      } catch {
        this.forget(job.step);
        complete = false;
        return false;
      }
    });
    this.setLocal(doc);
    return complete;
  }

  /* ---- conflicts ---- */

  /** Older steps may lie under somebody else's change now. The server checks that when undoing them. */
  private keepOnlyWaiting() {
    const mine = new Set(this.queue.map((j) => j.step));
    this.past = this.past.filter((s) => s.kind === 'local' && mine.has(s));
    this.future = this.future.filter((s) => s.kind === 'local' && mine.has(s));
  }

  /** Others have saved something: saving stops, and the person decides. */
  private ask(theirs: Target[] | null) {
    this.theirs = theirs;
    this.halted = 'conflict';
    this.publish();
  }

  /**
   * Every waiting change counts, also the one that is being made. What others did is only known since
   * the question was asked.
   */
  private overlapping(): Target[] | null {
    const mine = new Set(this.queue.flatMap((j) => j.targets));
    this.gesture?.targets.forEach((t) => mine.add(t));
    const doc = this.gesture?.doc ?? this.local;
    return this.theirs && clashingTargets([...mine], this.theirs, this.confirmed.doc, doc);
  }

  private question(): EditorState['conflict'] {
    if (this.halted !== 'conflict') return null;
    const before = this.state.conflict;
    // Everything was taken back, and the newest version is on its way
    if (before && !this.queue.length && !this.gesture) return before;
    const overlapping = this.overlapping();
    if (before && overlapping?.some((t) => !before.overlapping?.includes(t)))
      this.deafUntil = Date.now() + READING;
    return { overlapping };
  }

  /** Goes on from a newer version, with what waits on top. False if some of it has no place there. */
  private goOn({ document, revision }: Version): boolean {
    this.confirmed = { doc: document, head: revision };
    this.halted = null;
    const complete = this.replay();
    if (!complete) this.emit({ type: 'mergedPartly' });
    return complete;
  }

  /**
   * The same with a version that holds the work of others. If what waits would write over it at places
   * the person was not asked about (`named`), nothing is taken over, and the question is asked.
   */
  private join(version: Version, named: Target[] = []): boolean {
    this.theirs = changedTargets(this.confirmed.doc, version.document);
    if (this.overlapping()!.some((t) => !named.includes(t))) {
      this.ask(this.theirs);
      return false;
    }
    this.keepOnlyWaiting();
    return this.goOn(version);
  }

  /** Puts the waiting changes on top of what the others saved, as far as the question has said so. */
  async merge(): Promise<void> {
    if (this.halted !== 'conflict' || Date.now() < this.deafUntil) return;
    const named = this.state.conflict?.overlapping ?? [];
    this.finish();
    this.deafUntil = Date.now() + READING;
    let latest;
    try {
      latest = await this.api.draft();
    } catch (e) {
      this.refuse(e);
      return;
    }
    // Given up or undone in the meantime
    if (this.halted !== 'conflict') return;
    const complete = this.join(latest, named);
    this.publish();
    if ((await this.flush()) && complete) this.emit({ type: 'merged' });
  }

  /**
   * Gives up the waiting changes and shows what is on the server. What is done while that is loading
   * comes after this decision, so it goes on top.
   */
  async reload(): Promise<void> {
    this.finish();
    const given = new Set(this.queue);
    while (this.running) await new Promise<void>((ok) => this.waiters.push(ok));
    let latest;
    try {
      latest = await this.api.draft();
    } catch (e) {
      return this.refuse(e);
    }
    // Decided in another way in the meantime
    if (this.halted !== 'conflict' || latest.revision.number < this.confirmed.head.number) return;
    this.queue = this.queue.filter((j) => !given.has(j));
    this.keepOnlyWaiting();
    // What was done to something that is given up goes with it
    const complete = this.replay();
    if (!complete) this.emit({ type: 'mergedPartly' });
    const joined = this.join(latest);
    this.publish(joined ? { savedAt: Date.now() } : {});
    if (complete && joined) this.emit({ type: 'reloaded', number: latest.revision.number });
    this.wake();
    void this.loadRevisions();
    void this.drain();
  }

  /** Starts from a draft of the server, without anything that was done before. */
  private begin(
    { document, revision }: Pick<DraftPayload, 'document' | 'revision'>,
    patch: Partial<EditorState> = {},
  ) {
    this.stopTimer();
    if (this.burst) clearTimeout(this.burst.timer);
    this.halted = null;
    this.queue = [];
    this.past = [];
    this.future = [];
    this.gesture = null;
    this.burst = null;
    this.confirmed = { doc: document, head: revision };
    this.setLocal(document);
    this.publish(patch);
  }

  /* ---- a screen that comes and goes ---- */

  /** Nothing is on its way to the server, and nothing waits for a decision. */
  private get idle(): boolean {
    return !this.waiting && !this.running && !this.paused && !this.halted;
  }

  /**
   * The studio is opened again, with the draft of the page. A newer one takes the place of what is
   * here. Changes the server does not have yet come first: its next answer decides about those (R02).
   */
  meet(draft: DraftPayload): void {
    if (this.idle && draft.revision.number > this.confirmed.head.number)
      this.begin(draft, { revisions: [] });
  }

  /**
   * Looks for something newer on the server. The router shows a page one comes back to as it was at
   * the first visit, and an AI run or another person may have saved in the meantime.
   */
  async catchUp(): Promise<void> {
    const newest = (await this.loadRevisions())[0]?.number ?? 0;
    const behind = () => this.idle && newest > this.confirmed.head.number;
    if (!behind()) return;
    try {
      const latest = await this.api.draft();
      if (!behind()) return;
      this.begin(latest);
      void this.loadRevisions();
    } catch {
      // The next change will tell
    }
  }

  /** Gives up what the server does not have. The person was asked before. */
  discard(): void {
    this.held.clear();
    this.begin({ document: this.confirmed.doc, revision: this.confirmed.head });
  }
}

type Timer = ReturnType<typeof setTimeout>;

const revisionOf = (s: Step) =>
  s.kind === 'local' ? s.saved : s.kind === 'remote' ? s.revision : undefined;
