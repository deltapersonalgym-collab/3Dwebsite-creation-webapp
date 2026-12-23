/**
 * 起動：pnpm --filter @voxigon/sample-extension start
 *
 *   VOXIGON_BASE_URL     プラットフォームの URL（例 http://127.0.0.1:3000）
 *   EXTENSION_ID       manifest の id（既定 example.business-calendar）
 *   EXTENSION_SECRET   登録したときに一度だけ表示された秘密鍵（vxs_…）。秘密の保存場所から渡す
 *   PORT               待ち受ける番号（既定 4020）
 *   DATA_FILE          状態を書き出すファイル（省略するとメモリだけ）
 *   STATUS_TOKEN       GET /status を使うときの鍵（省略すると /status は使えない）
 */
import { createApp } from './app';
import { EXTENSION_ID } from './manifest';
import { Store } from './store';

const required = (name: string) => {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} を指定してください（docs/extensions/README.md を参照）`);
    process.exit(2);
  }
  return v;
};

const port = Number(process.env.PORT ?? 4020);
const { server } = createApp({
  platformUrl: required('VOXIGON_BASE_URL'),
  extensionId: process.env.EXTENSION_ID ?? EXTENSION_ID,
  secret: required('EXTENSION_SECRET'),
  store: new Store(process.env.DATA_FILE),
  statusToken: process.env.STATUS_TOKEN,
  // 秘密の値・顧客のデータはログに出さない
  log: (msg, data) => console.log(JSON.stringify({ time: new Date().toISOString(), msg, ...data })),
});

server.listen(port, process.env.HOST ?? '127.0.0.1', () => {
  console.log(JSON.stringify({ msg: 'sample extension listening', port }));
});

const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
