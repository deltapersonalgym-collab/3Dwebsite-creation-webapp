// ワーカー・マイグレーションCLIを依存込みの単一ファイルにまとめる。
// 本番イメージでは node_modules や tsx なしで `node dist/<name>.mjs` として実行する。
import { build } from 'esbuild';

await build({
  entryPoints: {
    worker: 'src/worker/main.ts',
    migrate: 'src/server/db/migrate-cli.ts',
    admin: 'src/server/admin-cli.ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // pg のネイティブ拡張は使わない。sharp（画像の幅違いの版）はネイティブのため束ねず、
  // 実行時は apps/web/node_modules/sharp から読む（本番イメージは standalone の node_modules。prepare-standalone.mjs）。
  // @playwright/test は描画の確認（AI_RENDER_REVIEW=on、既定 off）のときだけ読む開発用の依存で束ねない。
  // 本番のワーカーの像にはブラウザがないので、読めなければ確認を飛ばし検証済みの初稿を保つ（ブラウザを入れるのは P2）
  external: ['pg-native', 'sharp', '@playwright/test'],
  // 依存内の CommonJS が require を使えるようにする
  banner: {
    js: [
      "import { createRequire as __createRequire } from 'node:module';",
      "import { fileURLToPath as __fileURLToPath } from 'node:url';",
      "import { dirname as __pathDirname } from 'node:path';",
      'const require = __createRequire(import.meta.url);',
      'const __filename = __fileURLToPath(import.meta.url);',
      'const __dirname = __pathDirname(__filename);',
    ].join('\n'),
  },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  tsconfig: 'tsconfig.json',
  sourcemap: true,
  logLevel: 'info',
});
