import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../src/server/db/client';
import { jobs } from '../src/server/db/schema';
import { STORAGE_DELETE_JOB, storageDeleteHandler } from '../src/server/storage/deletion';

/** What the worker does in the hour after something of an organization was deleted: the files go too */
export async function deleteFilesOf(db: Database, orgId: string) {
  const waiting = await db
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.type, STORAGE_DELETE_JOB),
        eq(jobs.status, 'queued'),
        sql`${jobs.payload}::text like ${`%${orgId}%`}`,
      ),
    );
  for (const job of waiting) {
    await storageDeleteHandler.run({ db, job, signal: new AbortController().signal });
    await db.update(jobs).set({ status: 'succeeded' }).where(eq(jobs.id, job.id));
  }
}
