import { loadEnv } from '../env-loader';

loadEnv();

const { getConfig } = await import('../config');
const { runMigrations, migrationsFolder } = await import('./migrate');

const config = getConfig();
const started = Date.now();
console.log(
  JSON.stringify({
    level: 'info',
    msg: 'migration start',
    folder: migrationsFolder(),
    env: config.APP_ENV,
  }),
);
await runMigrations(config.DATABASE_URL);
// 公式の拡張（GA4・HubSpot・Slack）の版を、コードにある manifest に合わせて用意する
const { createDb } = await import('./client');
const { ensureOfficialExtensions } = await import('../services/extensions');
const state = createDb(config.DATABASE_URL, 1);
try {
  await ensureOfficialExtensions(state.db);
} finally {
  await state.pool.end();
}
console.log(JSON.stringify({ level: 'info', msg: 'migration done', ms: Date.now() - started }));
