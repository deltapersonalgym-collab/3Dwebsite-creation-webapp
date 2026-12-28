/**
 * The certificate of a hostname goes after the last site that used it. The transaction that gives the name up leaves a
 * job. When it is refused, nothing has been touched; when it is committed, a service that does not answer keeps nothing,
 * because the job tries again.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../db/client';
import { jobs, siteDomains } from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { enqueueJob } from '../jobs/queue';
import type { JobHandler } from '../jobs/worker';
import { getCertProvider, type CertProvider } from './certs';

export const CERT_REMOVE_JOB = 'domain.certificate_remove';

/** Takes these names away from the service that issues certificates, as soon as the transaction is committed */
export async function removeCertificatesLater(tx: Tx, hostnames: string[]): Promise<void> {
  for (const hostname of hostnames)
    await enqueueJob(tx, {
      // Without the organization: its deletion would take the job with it
      type: CERT_REMOVE_JOB,
      payload: { hostname },
      // After everything that somebody waits for
      priority: 200,
      // With the pauses in between this is about a day
      maxAttempts: 300,
    });
}

/** Whether a site of anybody has proved that the name is its own. It keeps it while it is archived */
const inUse = async (db: Database, hostname: string) =>
  withSystem(db, async (tx) => {
    const live = inArray(siteDomains.status, ['verified', 'active']);
    return (await tx.$count(siteDomains, and(eq(siteDomains.hostname, hostname), live))) > 0;
  });

export function createCertRemoveHandler(opts: { provider?: () => CertProvider } = {}): JobHandler {
  return {
    type: CERT_REMOVE_JOB,
    async run({ db, job }) {
      const { hostname } = job.payload as { hostname?: string };
      if (!hostname) return { skipped: 'done' };
      const provider = (opts.provider ?? getCertProvider)();
      if (!(await inUse(db, hostname))) await provider.remove(hostname);
      // Somebody can have proved the name while the service was removing it, or since an attempt whose answer got lost.
      // Their certificate has been asked for already, and nobody would ask again. A name that is there stays as it is
      const kept = await inUse(db, hostname);
      if (kept) await provider.request(hostname);
      // Customers have chosen the name, so it does not stay in the record of the job
      await db.update(jobs).set({ payload: {} }).where(eq(jobs.id, job.id));
      return { kept };
    },
  };
}

export const certRemoveHandler = createCertRemoveHandler();
