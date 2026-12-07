import { ConfigError, getConfig } from './server/config';

/**
 * 設定（必須サービス・本番での模擬アダプター禁止）を検査し、不備があれば起動を止める。
 * ビルド時（静的生成）は実行環境の鍵がないため検査しない。
 */
if (process.env.NEXT_PHASE !== 'phase-production-build') {
  try {
    const config = getConfig();
    console.warn(
      JSON.stringify({
        level: 'info',
        msg: 'config ok',
        env: config.APP_ENV,
        version: config.APP_VERSION,
      }),
    );
  } catch (err) {
    const problems = err instanceof ConfigError ? err.problems : [String(err)];
    console.error(
      JSON.stringify({ level: 'error', msg: 'invalid configuration; refusing to start', problems }),
    );
    process.exit(1);
  }
}
