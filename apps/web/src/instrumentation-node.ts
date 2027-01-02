import { ConfigError, getConfig } from './server/config';
import { drainDb } from './server/db/client';
import { listenHostProblem } from './server/publish/hosts';
import { stripInternalResponseHeaders } from './server/response-headers';

/**
 * 設定（必須サービス・本番での模擬アダプター禁止）を検査し、不備があれば起動を止める。
 * ビルド時（静的生成）は実行環境の鍵がないため検査しない。
 */
if (process.env.NEXT_PHASE !== 'phase-production-build') {
  // 公開サイトの応答に内部の経路（x-middleware-rewrite）を出さない
  stripInternalResponseHeaders();
  try {
    const config = getConfig();
    const listen = listenHostProblem(process.env.HOSTNAME);
    if (listen) throw new ConfigError([listen]);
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
  // On shutdown Next.js finishes the running requests and exits. Meanwhile the idle database
  // connections are closed. Without the handlers of Next.js a listener here would keep the
  // process alive, so it is only added when they are active
  if (!process.env.NEXT_MANUAL_SIG_HANDLE) {
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void drainDb());
  }
}
