/**
 * Files go after the rows that name them. The transaction that decides about a deletion takes the rows and leaves a job
 * with the names of the files. When it is refused, nothing has been touched; when it is committed, a store that does not
 * answer leaves no file behind, because the job tries again.
 */
import { eq } from 'drizzle-orm';
import { jobs } from '../db/schema';
import type { Tx } from '../db/tenant';
import { enqueueJob } from '../jobs/queue';
import { JobError, type JobHandler } from '../jobs/worker';
import { getStorage, type ObjectStorage } from './index';
import type { ListedObject } from './types';

export const STORAGE_DELETE_JOB = 'storage.delete';

/** Files per job */
const CHUNK = 500;
/** An attempt gives up after so many failures: with a store that is down, trying each file would take hours */
const FAILURES = 5;
/** Longer than anything runs that writes files (an export has half an hour) */
const LATE_MS = 60 * 60_000;

type Payload =
  | { files: string[] }
  /** `before`: only files that are older, because the folder stays in use */
  | { folders: string[]; before: string | null };

const enqueue = (tx: Tx, payload: Payload, runAt?: Date) =>
  enqueueJob(tx, {
    // Without the organization: its deletion would take the job with it
    type: STORAGE_DELETE_JOB,
    payload,
    runAt,
    // After everything that somebody waits for
    priority: 200,
    // With the pauses in between this is about a day
    maxAttempts: 300,
    timeoutMs: 10 * 60_000,
  });

/** Deletes files as soon as the transaction is committed */
export async function deleteFilesLater(tx: Tx, files: string[]): Promise<void> {
  for (let i = 0; i < files.length; i += CHUNK)
    await enqueue(tx, { files: files.slice(i, i + CHUNK) });
}

/**
 * Looks through the folders of what has been deleted once more, an hour later. A file is stored before the row that
 * names it, so an upload or a publication that was under way can leave some, and so can one that failed long ago.
 */
export async function sweepFoldersLater(
  tx: Tx,
  what: {
    orgId: string;
    siteIds: string[];
    /** The organization stays and may get new files: leave those that are written from now on */
    orgStays: boolean;
  },
): Promise<void> {
  const folders = [
    ...['org', 'public', 'exports'].map((use) => `${use}/${what.orgId}/`),
    ...what.siteIds.map((id) => `published/${id}/`),
  ];
  const now = Date.now();
  const before = what.orgStays ? new Date(now).toISOString() : null;
  await enqueue(tx, { folders, before }, new Date(now + LATE_MS));
}

/** The folder of one organization or one site. Everything else holds files of others too */
const OWN_FOLDER =
  /^(?:org|public|exports|published)\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/$/;

async function filesIn(storage: ObjectStorage, folders: string[], before: string | null) {
  const files: string[] = [];
  const goes = (f: ListedObject) => !before || f.at < new Date(before);
  for (const folder of folders) {
    if (!OWN_FOLDER.test(folder)) throw new JobError('消せないフォルダーです', 'wrong_folder');
    files.push(...(await storage.list(folder)).filter(goes).map((f) => f.key));
  }
  return files;
}

export function createStorageDeleteHandler(
  opts: { storage?: () => ObjectStorage } = {},
): JobHandler {
  return {
    type: STORAGE_DELETE_JOB,
    async run({ db, job, signal }) {
      const storage = (opts.storage ?? getStorage)();
      const payload = job.payload as Payload;
      const files =
        'folders' in payload
          ? await filesIn(storage, payload.folders, payload.before)
          : payload.files;
      const failed: string[] = [];
      let reason: unknown;
      let next = 0;
      while (next < files.length && failed.length < FAILURES && !signal.aborted) {
        const file = files[next++]!;
        // A file that is not there (any more) is no error
        await storage.delete(file).catch((err: unknown) => {
          failed.push(file);
          reason = err;
        });
      }
      const left = [...files.slice(next), ...failed];
      // The next attempt begins with the files that this one has not reached. In the end the names are gone from the
      // record of the job as well: customers have chosen them
      if ('files' in payload)
        await db
          .update(jobs)
          .set({ payload: { files: left } })
          .where(eq(jobs.id, job.id));
      if (left.length > 0)
        throw new JobError(
          `ファイルが${left.length}件残っています${reason instanceof Error ? `：${reason.message}` : ''}`,
          'files_left',
          true,
        );
      return { deleted: files.length };
    },
  };
}

export const storageDeleteHandler = createStorageDeleteHandler();
