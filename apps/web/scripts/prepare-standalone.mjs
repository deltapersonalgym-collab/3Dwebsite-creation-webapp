// next build の standalone 出力へ静的ファイルを配置し、単体で起動できる形にする。
import { cp, access } from 'node:fs/promises';

const target = '.next/standalone/apps/web';
await cp('.next/static', `${target}/.next/static`, { recursive: true });
try {
  await access('public');
  await cp('public', `${target}/public`, { recursive: true });
} catch {
  // public ディレクトリがない場合は何もしない
}
console.log(`standalone ready: node ${target}/server.js`);
