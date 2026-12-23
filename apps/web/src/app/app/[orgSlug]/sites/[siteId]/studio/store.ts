import { applyOps, deepEqual, EditError, type EditOp, type SiteDocument } from '@mirai/site-schema';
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
 * in between, saving stops and the person decides (R02).
 */

export interface EditorApi {
  edit(body: { baseRevisionId: string; ops: EditOp[]; summary?: string }): Promise<EditResponse>;
  undo(id: string, body: { baseRevisionId: string; force?: boolean }): Promise<EditResponse>;
  restore(id: string, body: { baseRevisionId: string }): Promise<EditResponse>;
  draft(): Promise<DraftPayload>;
  revisions(): Promise<RevisionMeta[]>;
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
  /** Places both sides changed. Empty when the changes do not touch each other. */
  conflict: { overlapping: string[] } | null;
  canUndo: boolean;
  canRedo: boolean;
  revisions: RevisionMeta[];
}

export type EditorEvent =
  /** The change breaks a rule of the document. Nothing happened. */
  | { type: 'invalid'; message: string }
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
/** What the server answers after making a revision. */
export interface Made {
  revision: Head;
  document: SiteDocument;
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
  sending: boolean;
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

export class EditorStore {
  private state: EditorState;
  private listeners = new Set<() => void>();
  private confirmed: { doc: SiteDocument; head: Head };
  private local: SiteDocument;
  private queue: Job[] = [];
  private past: Step[] = [];
  private future: Step[] = [];
  /** Change under the pointer or being typed, and the document that shows it. */
  private gesture: { ops: EditOp[]; on: SiteDocument; doc: SiteDocument } | null = null;
  private burst: { key: string; ops: EditOp[]; summary?: string; timer: Timer } | null = null;
  private running = false;
  /** The server is making a revision on its own. Changes wait until it is done. */
  private paused = false;
  private halted: 'conflict' | 'signedOut' | null = null;
  private retryTimer: Timer | null = null;
  private waiters: (() => void)[] = [];
  private emit: (event: EditorEvent) => void = () => {};
  /** Counts the changes that were taken back because the server refused them. */
  refusals = 0;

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
  /** Changes the server does not have yet. */
  get waiting(): number {
    return this.queue.length + (this.burst ? 1 : 0);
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
    // The document changed under the gesture: put the gesture on the new one, if it still fits
    if (this.gesture && this.gesture.on !== this.local) this.show(this.gesture.ops);
    this.state = {
      ...this.state,
      ...patch,
      doc: this.gesture?.doc ?? this.local,
      settled: this.local,
      head: this.confirmed.head,
      save: this.saveState(),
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
  }

  private show(ops: EditOp[] | null): boolean {
    if (!ops) {
      this.gesture = null;
      return true;
    }
    try {
      const doc = applyOps(this.local, ops).document;
      this.gesture = { ops, on: this.local, doc: share(this.state.doc, doc) };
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
    if (!ops && !this.gesture) return true;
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
      this.publish();
      this.emit({ type: 'invalid', message: e instanceof EditError ? e.message : textOf(e) });
      return false;
    }
    if (deepEqual(result.document, this.local)) {
      this.publish();
      return true;
    }
    const step: Local = { kind: 'local', ops, inverse: result.inverse, summary };
    this.setLocal(result.document);
    this.past.push(step);
    this.future = [];
    this.queue.push({ kind: 'edit', step, sending: false, attempts: 0 });
    this.publish();
    void this.drain();
    return true;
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

  /** Drops a running burst (Escape). */
  cancel(): void {
    if (this.burst) clearTimeout(this.burst.timer);
    this.burst = null;
    this.gesture = null;
    this.publish();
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

  async undo(): Promise<void> {
    if (this.paused) await this.settled();
    if (this.burst) return this.withdraw();
    if (this.gesture) return this.cancel();
    const step = this.past.at(-1) ?? this.older(await this.latestRevisions());
    if (!step) return this.emit({ type: 'nothingToUndo' });
    if (step.kind !== 'local') {
      const back = await this.takeBack(step);
      if (!back) return;
      this.past = this.past.filter((s) => s !== step);
      this.future.push(back);
      return this.publish();
    }
    let doc;
    try {
      doc = applyOps(this.local, step.inverse).document;
    } catch (e) {
      return this.refuse(e);
    }
    this.past.pop();
    this.future.push(step);
    this.setLocal(doc);
    const at = this.queue.findIndex((j) => j.kind === 'edit' && j.step === step && !j.sending);
    // A change that was never sent disappears. One the server has (or is getting) is undone there.
    if (at >= 0) this.queue.splice(at, 1);
    else this.queue.push({ kind: 'undo', step, sending: false, attempts: 0 });
    this.afterQueueChange();
  }

  async redo(): Promise<void> {
    if (this.paused) await this.settled();
    if (this.burst) this.finish();
    const step = this.future.at(-1);
    if (!step) return;
    if (step.kind !== 'local') {
      const again = await this.takeBack(step);
      if (!again) return;
      this.future = this.future.filter((s) => s !== step);
      this.past.push(again);
      return this.publish();
    }
    let result;
    try {
      result = applyOps(this.local, step.ops);
    } catch (e) {
      this.future = [];
      this.publish();
      return this.refuse(e);
    }
    this.future.pop();
    this.setLocal(result.document);
    const last = this.queue.at(-1);
    if (last?.kind === 'undo' && last.step === step && !last.sending) {
      this.queue.pop();
      this.past.push(step);
    } else {
      const again: Local = { ...step, inverse: result.inverse, saved: undefined };
      this.past.push(again);
      this.queue.push({ kind: 'edit', step: again, sending: false, attempts: 0 });
    }
    this.afterQueueChange();
  }

  private afterQueueChange() {
    // Nothing of one's own is left to protect
    if (this.queue.length === 0 && this.halted === 'conflict') return void this.reload();
    this.publish();
    void this.drain();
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

  /**
   * Takes back a step the server made. Returns the step that reverts this again.
   *
   * Steps are taken back newest first, so whatever came later at the same place is undone already.
   * The server cannot see that and would refuse, hence `force`.
   */
  private async takeBack(step: Remote | Restored): Promise<Step | null> {
    try {
      const r = await this.exclusive((baseRevisionId) =>
        step.kind === 'remote'
          ? this.api.undo(step.revision.id, { baseRevisionId, force: true })
          : this.api.restore(step.before.id, { baseRevisionId }),
      );
      if (!r) return null;
      if (step.kind === 'remote') {
        this.emit({ type: 'undone', number: step.revision.number });
        return { kind: 'remote', revision: r.revision };
      }
      this.emit({ type: 'restored', number: step.before.number });
      return { kind: 'restored', before: step.target, target: r.revision };
    } catch (e) {
      this.refuse(e);
      return null;
    }
  }

  /* ---- revisions made by the server ---- */

  /**
   * Runs work that makes a revision on the server, on top of everything that is saved. Changes made
   * meanwhile wait and go on top of the result. Returns null when saving is not possible now.
   */
  async exclusive<T extends Made>(work: (baseRevisionId: string) => Promise<T>): Promise<T | null> {
    if (this.paused) await this.settled();
    if (!(await this.flush())) {
      this.emit({ type: 'unsaved' });
      return null;
    }
    this.paused = true;
    this.publish();
    try {
      const r = await work(this.confirmed.head.id);
      this.confirmed = { doc: r.document, head: r.revision };
      this.replay();
      void this.loadRevisions();
      return r;
    } finally {
      this.paused = false;
      this.publish({ savedAt: Date.now() });
      this.wake();
      void this.drain();
    }
  }

  private async settled(): Promise<void> {
    while (this.paused) await new Promise<void>((ok) => this.waiters.push(ok));
  }

  /** Takes over a revision the server made (an accepted AI proposal). Undo takes it back. */
  async adopt<T extends Made>(work: (baseRevisionId: string) => Promise<T>): Promise<T | null> {
    const r = await this.exclusive(work);
    if (r?.changed) this.remember({ kind: 'remote', revision: r.revision });
    return r;
  }

  /**
   * Takes in a revision that an AI run of this person has saved while they went on editing. What they
   * changed meanwhile goes on top. Returns false when the result cannot be read now.
   */
  async pull(revisionId: string): Promise<boolean> {
    if (this.paused) await this.settled();
    this.paused = true;
    this.publish();
    try {
      while (this.running) await new Promise<void>((ok) => this.waiters.push(ok));
      const latest = await this.api.draft();
      if (latest.revision.id === this.confirmed.head.id) return true;
      const alone =
        latest.revision.id === revisionId &&
        latest.revision.number === this.confirmed.head.number + 1;
      this.confirmed = { doc: latest.document, head: latest.revision };
      if (!alone) this.keepOnlyWaiting();
      const complete = this.replay();
      if (alone) this.remember({ kind: 'remote', revision: latest.revision });
      // The AI's revision is the only thing the waiting changes could have collided with
      if (this.halted === 'conflict') this.halted = null;
      this.publish({ conflict: null, savedAt: Date.now() });
      if (!complete) this.emit({ type: 'mergedPartly' });
      return true;
    } catch (e) {
      this.refuse(e);
      return false;
    } finally {
      this.paused = false;
      this.publish();
      this.wake();
      if (!this.queue.length) void this.loadRevisions();
      void this.drain();
    }
  }

  private remember(step: Step) {
    // Changes made while the server was at work come after it
    const waiting = new Set<Step>(this.queue.map((j) => j.step));
    const at = this.past.findIndex((s) => waiting.has(s));
    this.past.splice(at < 0 ? this.past.length : at, 0, step);
    this.future = [];
    this.publish();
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
      const r = await this.exclusive((baseRevisionId) => {
        before = this.confirmed.head;
        return this.api.restore(rev.id, { baseRevisionId });
      });
      if (!r) return;
      if (r.changed) this.remember({ kind: 'restored', before, target: r.revision });
      this.emit({ type: 'restored', number: rev.number });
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
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.halted === 'signedOut') this.halted = null;
    if (this.queue.length) void this.drain();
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
          continue;
        }
        job.sending = true;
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
          job.sending = false;
          // Given up while it was on its way
          if (this.queue[0] !== job) continue;
          if (await this.failed(job, e)) return;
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

  /** Returns true when saving has to stop. */
  private async failed(job: Job, e: unknown): Promise<boolean> {
    const fate = fateOf(e);
    if (fate === 'conflict' && job.attempts > 1 && (await this.gotThrough(job))) return false;
    if (fate === 'conflict') {
      const d = (e as ApiError).details as { overlappingTargets?: string[] } | null;
      this.halted = 'conflict';
      this.publish({ conflict: { overlapping: d?.overlappingTargets ?? [] } });
      return true;
    }
    if (fate === 'signedOut') {
      this.halted = 'signedOut';
      return true;
    }
    if (fate === 'retry') {
      const wait = RETRY_AFTER[Math.min(job.attempts - 1, RETRY_AFTER.length - 1)]!;
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.drain();
      }, wait);
      return true;
    }
    this.queue.shift();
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

  /** The answer got lost, not the request: the server already has this change. */
  private async gotThrough(job: Job): Promise<boolean> {
    try {
      const latest = await this.api.draft();
      if (latest.revision.number !== this.confirmed.head.number + 1) return false;
      const ops = job.kind === 'edit' ? job.step.ops : job.step.inverse;
      if (!deepEqual(applyOps(this.confirmed.doc, ops).document, latest.document)) return false;
      this.arrived(job, { ...latest, changes: [], changed: true });
      return true;
    } catch {
      return false;
    }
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

  /** Puts the waiting changes on top of what the others saved. */
  async merge(): Promise<void> {
    if (this.halted !== 'conflict') return;
    let latest;
    try {
      latest = await this.api.draft();
    } catch (e) {
      this.refuse(e);
      return;
    }
    this.confirmed = { doc: latest.document, head: latest.revision };
    this.keepOnlyWaiting();
    const complete = this.replay();
    this.halted = null;
    this.publish({ conflict: null });
    if (await this.flush()) this.emit({ type: complete ? 'merged' : 'mergedPartly' });
  }

  /** Gives up the waiting changes and shows what is on the server. */
  async reload(): Promise<DraftPayload | null> {
    while (this.running) await new Promise<void>((ok) => this.waiters.push(ok));
    let latest;
    try {
      latest = await this.api.draft();
    } catch (e) {
      this.refuse(e);
      return null;
    }
    this.begin(latest, { savedAt: Date.now() });
    this.wake();
    void this.loadRevisions();
    this.emit({ type: 'reloaded', number: latest.revision.number });
    return latest;
  }

  /** Starts from a draft of the server, without anything that was done before. */
  private begin(
    { document, revision }: Pick<DraftPayload, 'document' | 'revision'>,
    patch: Partial<EditorState> = {},
  ) {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.burst) clearTimeout(this.burst.timer);
    this.retryTimer = null;
    this.halted = null;
    this.queue = [];
    this.past = [];
    this.future = [];
    this.gesture = null;
    this.burst = null;
    this.confirmed = { doc: document, head: revision };
    this.setLocal(document);
    this.publish({ conflict: null, ...patch });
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
    this.begin({ document: this.confirmed.doc, revision: this.confirmed.head });
  }
}

type Timer = ReturnType<typeof setTimeout>;

const revisionOf = (s: Step) =>
  s.kind === 'local' ? s.saved : s.kind === 'remote' ? s.revision : undefined;
