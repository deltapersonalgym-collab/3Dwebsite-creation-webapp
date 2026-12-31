import { loadEnv } from '../server/env-loader';

loadEnv();

const { getConfig } = await import('../server/config');
const { getDb, closeDb, setDbProfile } = await import('../server/db/client');
const { JobWorker } = await import('../server/jobs/worker');
const { allHandlers } = await import('../server/jobs/handlers');
const { log } = await import('../server/log');
const { alertOnJobFailure, alertOnJobRetry } = await import('../server/ops/alerts');

const config = getConfig();
setDbProfile('worker');
const db = getDb();
const worker = new JobWorker({
  db,
  handlers: allHandlers(),
  concurrency: config.WORKER_CONCURRENCY,
  pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
  leaseMs: config.WORKER_LEASE_MS,
  // 再試行の上限まで失敗したジョブのうち、運営者が動く必要のあるものを知らせる（M10。docs/OPERATIONS.md 15章）
  onJobFailed: (job, failure) => alertOnJobFailure(db, job, failure),
  onJobRetry: (job, failure) => alertOnJobRetry(db, job, failure),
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

// 毎日の契約の照合（M08）と、使わなくなった記録の掃除。同じ日の分は1件にまとまるため、何台起動しても重複しない
{
  const { scheduleDailyReconcile } = await import('../server/services/billing');
  const { scheduleMaintenance } = await import('../server/services/maintenance');
  const { withSystem } = await import('../server/db/tenant');
  await withSystem(getDb(), (tx) => scheduleDailyReconcile(tx)).catch((err) =>
    log.error('billing.reconcile_schedule_failed', { err: String(err) }),
  );
  await scheduleMaintenance(getDb()).catch((err) =>
    log.error('maintenance.schedule_failed', { err: String(err) }),
  );
}

// 稼働確認：取得ループが動いていれば 200。停止処理中は 503（配備先が再起動・切り替えの判断に使う）
if (config.WORKER_HEALTH_PORT) {
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    const s = worker.status();
    const ok = req.url === '/health' && s.running && !stopping;
    res.writeHead(req.url === '/health' ? (ok ? 200 : 503) : 404, {
      'content-type': 'application/json',
    });
    res.end(JSON.stringify({ status: ok ? 'ok' : 'stopping', ...s, version: config.APP_VERSION }));
  });
  server.listen(config.WORKER_HEALTH_PORT, () =>
    log.info('worker health endpoint listening', { port: config.WORKER_HEALTH_PORT }),
  );
}
