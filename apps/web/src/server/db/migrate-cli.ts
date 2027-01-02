import { loadEnv } from '../env-loader';

loadEnv();

const { getConfig } = await import('../config');
const { directDatabaseUrl, maskConnection } = await import('./connection');
const { runMigrations } = await import('./migrate');
const { migrationsFolder } = await import('./migrations');

const config = getConfig();
const url = directDatabaseUrl(config);
const started = Date.now();
console.log(
  JSON.stringify({
    level: 'info',
    msg: 'migration start',
    folder: migrationsFolder(),
    env: config.APP_ENV,
    target: maskConnection(url),
  }),
);
await runMigrations(url);
// 公式の拡張（GA4・HubSpot・Slack）の版を、コードにある manifest に合わせて用意する
const { createDb } = await import('./client');
const { ensureOfficialExtensions } = await import('../services/extensions');
const state = createDb(url, { max: 1, profile: 'migrate' });
try {
  await ensureOfficialExtensions(state.db);
} finally {
  await state.pool.end();
}
console.log(JSON.stringify({ level: 'info', msg: 'migration done', ms: Date.now() - started }));
