import nextEnv from '@next/env';

/** CLI・ワーカーでも Next.js と同じ優先順位で .env* を読み込む。 */
export function loadEnv(dir = process.cwd()): void {
  const dev = (process.env.APP_ENV ?? 'development') === 'development';
  nextEnv.loadEnvConfig(dir, dev);
}
