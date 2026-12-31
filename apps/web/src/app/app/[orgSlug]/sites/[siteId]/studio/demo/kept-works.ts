import { CURRENT_SCHEMA_VERSION, migrateDocument, type SiteLang } from '@mirai/site-schema';
import { noteKeptWork } from '@/lib/kept-work';
import type { LocalRevision } from './local-editor';
import type { LocalFile } from './local-files';
import type { Work } from './work';

/** A work in the list of those that this browser keeps. */
export interface KeptWork {
  id: string;
  template: string | null;
  lang: SiteLang;
  savedAt: number;
  /** Its newest revision. */
  head: string;
}

export interface WorkStore {
  /** Newest first. */
  list(): Promise<KeptWork[]>;
  read(id: string): Promise<Work | null>;
  /** Stores all of a work. `moved`: another window has gone on with it, and it stays as it is. */
  write(work: Work): Promise<'ok' | 'moved'>;
  /** Stores the newest revision of a work that is stored up to the one before. */
  append(work: Work): Promise<'ok' | 'moved' | 'gone'>;
  addFile(id: string, file: LocalFile): Promise<'ok' | 'gone'>;
  drop(id: string): Promise<void>;
}

/** Somebody who tries many templates keeps the last few. */
const MOST = 6;

const TABLES = ['works', 'revisions', 'files'] as const;
type Tables = (name: (typeof TABLES)[number]) => IDBObjectStore;
type Row<T> = T & { work: string };

/** The bytes of a file: Safari refuses to store a Blob while somebody browses privately. */
type StoredFile = Omit<LocalFile, 'blob'> & { bytes: ArrayBuffer };
/** Reading a Blob takes longer than a transaction stays open, so this comes before it. */
const packed = async ({ blob, ...file }: LocalFile): Promise<StoredFile> => ({
  ...file,
  bytes: await blob.arrayBuffer(),
});
const unpacked = ({ bytes, ...file }: StoredFile): LocalFile => ({
  ...file,
  blob: new Blob([bytes], { type: file.contentType }),
});

let database: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open('voxigon-works', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('works', { keyPath: 'id' });
      r.result.createObjectStore('revisions', { keyPath: ['work', 'number'] });
      r.result.createObjectStore('files', { keyPath: ['work', 'id'] });
    };
    r.onsuccess = () => {
      const again = () => (database = null);
      r.result.onclose = again;
      // Another window with a newer version of this page wants to change the tables
      r.result.onversionchange = () => {
        r.result.close();
        again();
      };
      ok(r.result);
    };
    r.onerror = () => no(r.error);
  }).catch((e) => {
    database = null;
    throw e;
  });
  return database;
}

async function transact<T>(mode: IDBTransactionMode, work: (table: Tables) => Promise<T>) {
  const tx = (await open()).transaction(TABLES, mode);
  const done = new Promise<void>((ok, no) => {
    tx.oncomplete = () => ok();
    tx.onabort = () => no(tx.error);
  });
  done.catch(() => {});
  let result: T;
  try {
    result = await work((name) => tx.objectStore(name));
  } catch (e) {
    // Half of a change must not stay behind
    if (!tx.error) tx.abort();
    throw e;
  }
  await done;
  return result;
}
const answer = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

const list = async (table: Tables) =>
  (await answer<KeptWork[]>(table('works').getAll())).sort((a, b) => b.savedAt - a.savedAt);
const find = (table: Tables, id: string) => answer<KeptWork | undefined>(table('works').get(id));
/** Everything of one work: lists sort behind numbers and strings. */
const allOf = (id: string) => IDBKeyRange.bound([id], [id, []]);

function note(table: Tables, { id, template, lang, log }: Work) {
  const entry: KeptWork = { id, template, lang, savedAt: Date.now(), head: log.at(-1)!.id };
  table('works').put(entry);
}
function erase(table: Tables, id: string) {
  table('works').delete(id);
  table('revisions').delete(allOf(id));
  table('files').delete(allOf(id));
}

/** In IndexedDB. Everything rejects if this browser does not offer it, or has no room left. */
export const keptWorks: WorkStore = {
  list: () => transact('readonly', list),

  async read(id) {
    const [entry, log, files] = await transact('readonly', (table) =>
      Promise.all([
        find(table, id),
        answer<Row<LocalRevision>[]>(table('revisions').getAll(allOf(id))),
        answer<Row<StoredFile>[]>(table('files').getAll(allOf(id))),
      ]),
    );
    if (!entry || !log.length) return null;
    try {
      return {
        id,
        template: entry.template,
        lang: entry.lang,
        log: upToDate(log),
        files: files.map(unpacked).sort((a, b) => b.addedAt - a.addedAt),
      };
    } catch {
      // Made with a newer version of this page, or damaged
      return null;
    }
  },

  async write(work) {
    const files = await Promise.all(work.files.map(packed));
    const result = await transact('readwrite', async (table) => {
      const kept = await find(table, work.id);
      if (kept && !work.log.some((r) => r.id === kept.head)) return 'moved';
      table('revisions').delete(allOf(work.id));
      for (const r of work.log) table('revisions').put({ ...r, work: work.id });
      for (const f of files) table('files').put({ ...f, work: work.id });
      note(table, work);
      for (const old of (await list(table)).slice(MOST)) erase(table, old.id);
      return 'ok';
    });
    if (result === 'ok') noteKeptWork(true);
    return result;
  },

  async append(work) {
    const [first, oldest] = work.log;
    const [before, revision] = work.log.slice(-2);
    const result = await transact('readwrite', async (table) => {
      const kept = await find(table, work.id);
      if (!kept) return 'gone';
      if (kept.head !== before!.id) return 'moved';
      table('revisions').put({ ...revision!, work: work.id });
      // What the history has let go of
      if (oldest!.number > first!.number + 1)
        table('revisions').delete(
          IDBKeyRange.bound([work.id, first!.number], [work.id, oldest!.number], true, true),
        );
      note(table, work);
      return 'ok';
    });
    // Some browsers let go of a cookie after a week. Its time starts again with every change
    if (result === 'ok') noteKeptWork(true);
    return result;
  },

  async addFile(id, file) {
    const stored = await packed(file);
    return transact('readwrite', async (table) => {
      if (!(await find(table, id))) return 'gone';
      table('files').put({ ...stored, work: id });
      return 'ok';
    });
  },

  async drop(id) {
    const left = await transact('readwrite', async (table) => {
      erase(table, id);
      return (await list(table)).length;
    });
    noteKeptWork(left > 0);
  },
};

/**
 * The site may have been made with an earlier form of the documents. Its states go on then, but
 * undo cannot go back through them: the operations belong to the old form.
 */
function upToDate(log: LocalRevision[]): LocalRevision[] {
  const newest = log.length - 1;
  return log.map((r, i) => {
    if (i !== newest && r.document.schemaVersion === CURRENT_SCHEMA_VERSION) return r;
    const { document, migrated } = migrateDocument(r.document);
    return migrated ? { ...r, document, inverse: [] } : r;
  });
}
