import {
  applyOps,
  changedTargets,
  clashingTargets,
  diffDocuments,
  EditError,
  overlappingTargets,
  type Change,
  type EditOp,
  type SiteDocument,
} from '@mirai/site-schema';
import { ApiError } from '@/lib/api-client';
import { uuid } from '@/lib/uuid';
import type { DraftPayload, EditResponse, RevisionMeta } from '../../studio-types';
import type { EditorApi } from '../store';

/** One saved state of a site without an account. The server's `siteRevisions` hold the same. */
export interface LocalRevision {
  id: string;
  number: number;
  source: 'create' | 'manual' | 'undo' | 'restore';
  summary: string;
  createdAt: string;
  parentId: string | null;
  undoOfRevisionId: string | null;
  restoredFromRevisionId: string | null;
  document: SiteDocument;
  /** Operations that take this revision back. */
  inverse: EditOp[];
  targets: string[];
}

/** Where the revisions are kept. Without one they last as long as the page. */
export interface Shelf {
  /**
   * Takes the revisions with a new one at the end. Rejects with `Moved` if another window has added
   * one in its place.
   */
  add(log: LocalRevision[]): Promise<void>;
  /** The revisions that are kept, oldest first. Null while none are. */
  read(): Promise<LocalRevision[] | null>;
}
/** The newest revision is not the one a change was made on. */
export class Moved extends Error {}

export interface RevisionWords {
  changes(list: Change[]): string;
  undo(number: number): string;
  restore(number: number): string;
  error(
    code:
      | 'revision_conflict'
      | 'not_found'
      | 'edit_invalid'
      | 'edit_not_found'
      | 'edit_forbidden_field'
      | 'undo_conflict'
      | 'already_undone'
      | 'undo_failed'
      | 'not_undoable',
  ): string;
}

/** The history shows the newest 30, and undo goes back through what is kept. */
const KEPT = 60;
/** The first one always stays, to begin again from. */
const trimmed = (log: LocalRevision[]) =>
  log.length > KEPT ? [log[0]!, ...log.slice(1 - KEPT)] : log;

export function firstRevision(document: SiteDocument, summary: string): LocalRevision {
  return {
    id: uuid(),
    number: 1,
    source: 'create',
    summary,
    createdAt: new Date().toISOString(),
    parentId: null,
    undoOfRevisionId: null,
    restoredFromRevisionId: null,
    document,
    inverse: [],
    targets: [],
  };
}

/**
 * Keeps the document of somebody without an account. It answers like the server
 * (`server/services/sites.ts`) and uses the same functions, so saving, undo, history and restoring
 * work as usual, and the document later passes the checks of the server.
 */
export class LocalEditor implements EditorApi {
  private log: LocalRevision[];
  private last: Promise<unknown> = Promise.resolve();

  /** `log` holds what is known so far, oldest first, and at least the first revision. */
  constructor(
    log: LocalRevision[],
    private readonly words: RevisionWords,
    private readonly shelf?: Shelf,
  ) {
    this.log = log;
  }

  get head(): LocalRevision {
    return this.log.at(-1)!;
  }
  /** What the studio starts with. */
  get start(): DraftPayload {
    const { id, number, document } = this.head;
    return {
      site: { id: 'local', name: document.meta.name },
      revision: { id, number },
      document,
      migratedFrom: null,
    };
  }

  readonly edit: EditorApi['edit'] = ({ baseRevisionId, ops, summary }) =>
    this.inTurn(async () => {
      this.expect(baseRevisionId, ops);
      const { head } = this;
      let result;
      try {
        result = applyOps(head.document, ops);
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
        throw this.error(e.code === 'not_found' ? 409 : 400, `edit_${e.code}`, e.details);
      }
      const changes = diffDocuments(head.document, result.document);
      if (!changes.length) return this.answer(head, changes);
      return this.add(changes, {
        source: 'manual',
        summary: summary || this.words.changes(changes.slice(0, 3)),
        ...result,
      });
    });

  readonly undo: EditorApi['undo'] = (id, { baseRevisionId, force }) =>
    this.inTurn(async () => {
      this.expect(baseRevisionId);
      const { head } = this;
      const target = this.find(id);
      if (!target.inverse.length) throw this.error(400, 'not_undoable');
      if (this.undone().has(id)) throw this.error(409, 'already_undone');
      let result: ReturnType<typeof applyOps> | EditError;
      try {
        result = applyOps(head.document, target.inverse);
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
        result = e;
      }
      const since = this.targetsSince(target);
      const overlapping =
        result instanceof EditError
          ? overlappingTargets(target.targets, since)
          : // Only what would change now. A restored version may have taken it back already
            clashingTargets(
              changedTargets(head.document, result.document),
              since,
              head.document,
              result.document,
            );
      if (overlapping.length && !force)
        throw this.error(409, 'undo_conflict', { overlappingTargets: overlapping });
      if (result instanceof EditError) throw this.error(409, 'undo_failed', result.details);
      return this.add(diffDocuments(head.document, result.document), {
        source: 'undo',
        summary: this.words.undo(target.number),
        undoOfRevisionId: id,
        ...result,
      });
    });

  readonly restore: EditorApi['restore'] = (id, { baseRevisionId }) =>
    this.inTurn(async () => {
      this.expect(baseRevisionId);
      const { head } = this;
      const target = this.find(id);
      const changes = diffDocuments(head.document, target.document);
      if (!changes.length) return this.answer(head, changes);
      return this.add(changes, {
        source: 'restore',
        summary: this.words.restore(target.number),
        restoredFromRevisionId: id,
        document: target.document,
        inverse: [],
        targets: changedTargets(head.document, target.document),
      });
    });

  readonly draft: EditorApi['draft'] = () =>
    this.inTurn(async () => {
      await this.reread();
      return this.start;
    });

  readonly revisions = async (before = Infinity): Promise<RevisionMeta[]> => {
    const undone = this.undone();
    return this.log
      .filter((r) => r.number < before)
      .slice(-30)
      .reverse()
      .map(({ document: _d, inverse, targets: _t, parentId: _p, ...r }) => ({
        ...r,
        undoable: inverse.length > 0,
        undone: undone.has(r.id),
      }));
  };

  readonly document: EditorApi['document'] = async (id) => this.find(id).document;

  readonly changesOf = async (id: string): Promise<Change[]> => {
    const revision = this.find(id);
    const parent = this.log.find((r) => r.id === revision.parentId);
    return parent ? diffDocuments(parent.document, revision.document) : [];
  };

  private find(id: string): LocalRevision {
    const r = this.log.find((x) => x.id === id);
    if (!r) throw this.error(404, 'not_found');
    return r;
  }
  private undone() {
    return new Set(this.log.map((r) => r.undoOfRevisionId));
  }
  private targetsSince(r: LocalRevision): string[] {
    return this.log.filter((x) => x.number > r.number).flatMap((x) => x.targets);
  }

  /** Refuses work that was not done on the newest revision, and names what both sides changed. */
  private expect(base: string, ops: EditOp[] = []) {
    if (base === this.head.id) return;
    const from = this.log.find((r) => r.id === base);
    let mine: string[] = [];
    try {
      if (from) mine = applyOps(from.document, ops).targets;
    } catch {
      // Not possible on its own base either. The next attempt will say so
    }
    throw this.error(409, 'revision_conflict', {
      overlappingTargets: from ? overlappingTargets(mine, this.targetsSince(from)) : [],
    });
  }

  private async add(
    changes: Change[],
    next: Pick<LocalRevision, 'source' | 'summary' | 'document' | 'inverse' | 'targets'> &
      Partial<LocalRevision>,
  ): Promise<EditResponse> {
    const { head } = this;
    const revision: LocalRevision = {
      ...firstRevision(next.document, next.summary),
      ...next,
      number: head.number + 1,
      parentId: head.id,
    };
    const log = trimmed([...this.log, revision]);
    try {
      await this.shelf?.add(log);
    } catch (e) {
      if (!(e instanceof Moved)) throw e;
      await this.reread();
      throw this.error(409, 'revision_conflict', {
        overlappingTargets: overlappingTargets(next.targets, this.targetsSince(head)),
      });
    }
    this.log = log;
    return this.answer(revision, changes);
  }

  private async reread() {
    const kept = await this.shelf?.read();
    if (kept) this.log = kept;
  }

  private answer({ id, number, document }: LocalRevision, changes: Change[]): EditResponse {
    return { revision: { id, number }, document, changes, changed: changes.length > 0 };
  }

  private error(
    status: number,
    code: Parameters<RevisionWords['error']>[0],
    details: unknown = null,
  ) {
    return new ApiError(status, code, this.words.error(code), details);
  }

  /** One after the other, as the server does by locking the site. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = this.last.then(work);
    this.last = run.catch(() => undefined);
    return run;
  }
}
