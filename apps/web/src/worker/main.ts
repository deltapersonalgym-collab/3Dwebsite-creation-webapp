import { loadEnv } from '../server/env-loader';

loadEnv();

const { getConfig } = await import('../server/config');
const { getDb, closeDb } = await import('../server/db/client');
const { JobWorker } = await import('../server/jobs/worker');
const { allHandlers } = await import('../server/jobs/handlers');
const { log } = await import('../server/log');

const config = getConfig();
const worker = new JobWorker({
  db: getDb(),
  handlers: allHandlers(),
  concurrency: config.WORKER_CONCURRENCY,
  pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
  leaseMs: config.WORKER_LEASE_MS,
});

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info('worker shutdown requested', { signal });
  await worker.stop();
  await closeDb();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

log.info('worker boot', { env: config.APP_ENV, version: config.APP_VERSION });
worker.start();
