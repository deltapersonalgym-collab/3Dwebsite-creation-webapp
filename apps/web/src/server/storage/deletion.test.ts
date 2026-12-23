import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { jobs, type Job } from '../db/schema';
import { withSystem } from '../db/tenant';
import {
  createStorageDeleteHandler,
  deleteFilesLater,
  STORAGE_DELETE_JOB,
  sweepFoldersLater,
} from './deletion';
import type { ObjectStorage } from './types';

const { db, close } = testDb();
afterAll(close);

/** A store in the memory, with files that cannot be deleted */
class Memory implements Pick<ObjectStorage, 'delete' | 'list'> {
  readonly files = new Map<string, Date>();
  broken: (key: string) => boolean = () => false;
  attempts = 0;

  async delete(key: string) {
    this.attempts++;
    if (this.broken(key)) throw new Error('connection refused');
    this.files.delete(key);
  }
  async list(folder: string) {
    return [...this.files]
      .filter(([key]) => key.startsWith(folder))
      .map(([key, at]) => ({ key, at }));
  }
}

/** @returns the jobs that `work` leaves */
async function jobsOf(work: Parameters<typeof withSystem<void>>[1]): Promise<Job[]> {
  return withSystem(db, async (tx) => {
    await work(tx);
    // Only what this transaction has added: other test files use the same table
    return tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.type, STORAGE_DELETE_JOB), sql`xmin = pg_current_xact_id()::xid`));
  });
}

const storage = new Memory();
/** One attempt, with the record of the job as it is in the database */
async function attempt({ id }: Job, signal = new AbortController().signal) {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id));
  const handler = createStorageDeleteHandler({
    storage: () => storage as unknown as ObjectStorage,
  });
  return handler.run({ db, job: job!, signal });
}
const payload = async ({ id }: Job) =>
  (await db.select().from(jobs).where(eq(jobs.id, id)))[0]!.payload;

const names = (n: number, folder = `org/${randomUUID()}`) =>
  Array.from({ length: n }, (_, i) => `${folder}/${i}`);
const put = (keys: string[], at = new Date()) => keys.forEach((k) => storage.files.set(k, at));

describe('files of something that was deleted', () => {
  it('go in jobs of a bearable size that belong to no organization', async () => {
    const files = names(1201);
    const made = await jobsOf((tx) => deleteFilesLater(tx, files));
    expect(made.map((j) => (j.payload.files as string[]).length).sort()).toEqual([201, 500, 500]);
    expect(made.every((j) => j.orgId === null)).toBe(true);
    put(files);
    for (const job of made) await attempt(job);
    expect(files.filter((f) => storage.files.has(f))).toEqual([]);
    expect(await jobsOf((tx) => deleteFilesLater(tx, []))).toEqual([]);
  });

  it('all go in the end, although the store fails in the middle', async () => {
    const files = names(20);
    put(files);
    const [job] = await jobsOf((tx) => deleteFilesLater(tx, files));
    let answers = 7;
    storage.broken = () => answers-- <= 0;
    storage.attempts = 0;
    await expect(attempt(job!)).rejects.toMatchObject({ code: 'files_left', retryable: true });
    // It does not try every file while the store is down
    expect(storage.attempts).toBe(12);
    expect((await payload(job!)).files).toHaveLength(13);
    storage.broken = () => false;
    expect(await attempt(job!)).toEqual({ deleted: 13 });
    expect(files.filter((f) => storage.files.has(f))).toEqual([]);
    // Customers have chosen the names, so they do not stay in the record of the job
    expect(await payload(job!)).toEqual({ files: [] });
    expect(await attempt(job!)).toEqual({ deleted: 0 });
  });

  it('do not wait for one that cannot be deleted', async () => {
    const files = names(30);
    put(files);
    const [job] = await jobsOf((tx) => deleteFilesLater(tx, files));
    storage.broken = (key) => files.indexOf(key) < 6;
    await expect(attempt(job!)).rejects.toThrow();
    await expect(attempt(job!)).rejects.toThrow();
    expect(files.filter((f) => storage.files.has(f))).toEqual(files.slice(0, 6));
    storage.broken = () => false;
    await attempt(job!);
    expect(files.filter((f) => storage.files.has(f))).toEqual([]);
  });
});

describe('the folders of something that was deleted', () => {
  const [orgId, siteId] = [randomUUID(), randomUUID()];
  const left = [
    `org/${orgId}/stills/${siteId}/late.webp`,
    `public/${orgId}/failed.png`,
    `exports/${orgId}/x/part-1.zip`,
    `published/${siteId}/x/pages/index.html`,
  ];
  const others = [`org/${randomUUID()}/a`, `published/${randomUUID()}/a`, 'runtime/three.js'];

  it('are looked through again an hour later, for files that came late', async () => {
    const [job] = await jobsOf((tx) =>
      sweepFoldersLater(tx, { orgId, siteIds: [siteId], orgStays: false }),
    );
    expect(job!.runAt.getTime() - Date.now()).toBeGreaterThan(59 * 60_000);
    put([...left, ...others], new Date(Date.now() + 60_000));
    expect(await attempt(job!)).toEqual({ deleted: 4 });
    for (const key of left) expect(storage.files.has(key), key).toBe(false);
    for (const key of others) expect(storage.files.has(key), key).toBe(true);
  });

  it('keep what an organization that stays has stored since', async () => {
    put(left, new Date(Date.now() - 60_000));
    const [job] = await jobsOf((tx) =>
      sweepFoldersLater(tx, { orgId, siteIds: [siteId], orgStays: true }),
    );
    const fresh = `org/${orgId}/assets/new.png`;
    put([fresh], new Date(Date.now() + 1000));
    expect(await attempt(job!)).toEqual({ deleted: 4 });
    expect(storage.files.has(fresh)).toBe(true);
  });

  it('are never those of everybody', async () => {
    const [job] = await jobsOf((tx) =>
      sweepFoldersLater(tx, { orgId: '', siteIds: [], orgStays: false }),
    );
    await expect(attempt(job!)).rejects.toMatchObject({ code: 'wrong_folder', retryable: false });
    for (const folder of ['org/', 'runtime/', `org/${orgId}`, `system/${orgId}/`]) {
      await db
        .update(jobs)
        .set({ payload: { folders: [folder], before: null } })
        .where(eq(jobs.id, job!.id));
      await expect(attempt(job!), folder).rejects.toMatchObject({ code: 'wrong_folder' });
    }
    for (const key of others) expect(storage.files.has(key), key).toBe(true);
  });
});
