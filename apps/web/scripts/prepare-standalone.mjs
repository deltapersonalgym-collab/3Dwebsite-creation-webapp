// next build の standalone 出力へ静的ファイルを配置し、単体で起動できる形にする。
import { execFileSync } from 'node:child_process';
import { access, cp, mkdir, readdir, symlink, lstat } from 'node:fs/promises';
import path from 'node:path';

const target = '.next/standalone/apps/web';
await cp('.next/static', `${target}/.next/static`, { recursive: true });
try {
  await access('public');
  await cp('public', `${target}/public`, { recursive: true });
} catch {
  // public ディレクトリがない場合は何もしない
}

// ワーカー（dist/worker.mjs）は公開のジョブで sharp（ネイティブ）を使う。standalone の node_modules には
// Next が画像の最適化のために sharp と libvips を含めるので、apps/web から読めるようにリンクを張る。
const pnpmDir = '.next/standalone/node_modules/.pnpm';
const sharpDir = (await readdir(pnpmDir)).find((d) => d.startsWith('sharp@'));
if (!sharpDir)
  throw new Error('standalone の出力に sharp がありません（画像の幅違いの版を作れません）');
const link = `${target}/node_modules/sharp`;
await mkdir(path.dirname(link), { recursive: true });
const exists = await lstat(link).catch(() => null);
if (!exists)
  await symlink(
    path.relative(path.dirname(link), `${pnpmDir}/${sharpDir}/node_modules/sharp`),
    link,
  );
// 本番と同じ配置で読み込めることを確かめる（standalone の中の sharp を、ネイティブのライブラリを含めて）
const check = [
  "import { createRequire } from 'node:module';",
  "const resolved = createRequire(process.cwd() + '/').resolve('sharp');",
  "if (!resolved.includes('/.next/standalone/')) throw new Error('standalone の外の sharp を読んでいます: ' + resolved);",
  'const s = (await import(resolved)).default;',
  "await s({ create: { width: 2, height: 2, channels: 3, background: '#fff' } }).png().toBuffer();",
].join('\n');
execFileSync(process.execPath, ['--input-type=module', '-e', check], {
  cwd: target,
  stdio: 'inherit',
});
console.log(`standalone ready: node ${target}/server.js`);
