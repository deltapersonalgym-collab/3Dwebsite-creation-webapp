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
console.log(JSON.stringify({ level: 'info', msg: 'migration done', ms: Date.now() - started }));
