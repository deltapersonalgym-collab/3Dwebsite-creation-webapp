import { eq } from 'drizzle-orm';
import { formDeliveries, type FormDelivery } from '../db/schema';
import type { Tx } from '../db/tenant';
import { enqueueJob } from '../jobs/queue';

export const FORM_DELIVER_JOB = 'form.deliver';

/**
 * Queues a delivery of a form message.
 *
 * @param origin Address of the published site. The mail with a document links to it
 * @param key Tells the first attempt and every later one apart: the same key queues a delivery only once
 */
export async function enqueueDelivery(
  tx: Tx,
  d: FormDelivery,
  origin: string | null,
  key: string,
): Promise<void> {
  const { job } = await enqueueJob(tx, {
    type: FORM_DELIVER_JOB,
    orgId: d.orgId,
    payload: { deliveryId: d.id, ...(origin ? { origin } : {}) },
    idempotencyKey: `form:${d.id}:${key}`,
    priority: 30,
    maxAttempts: d.channel === 'webhook' ? 8 : 3,
    timeoutMs: 30_000,
  });
  await tx
    .update(formDeliveries)
    .set({ status: 'pending', jobId: job.id, updatedAt: new Date() })
    .where(eq(formDeliveries.id, d.id));
}
