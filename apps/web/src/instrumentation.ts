/**
 * サーバー起動時に1回だけ実行される。Node.js 実行時のみ設定を検査する
 * （Edge 用バンドルに Node 専用APIを含めないため、処理は別ファイルに置く）。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./instrumentation-node');
  }
}
