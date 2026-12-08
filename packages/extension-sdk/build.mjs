// 外部の開発者に配る形（dist/index.js・dist/cli.js と型定義）を作る
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: ['zod'],
};
await build({ ...common, entryPoints: ['src/index.ts'], outfile: 'dist/index.js' });
await build({
  ...common,
  platform: 'browser',
  entryPoints: ['src/browser.ts'],
  outfile: 'dist/browser.js',
});
await build({
  ...common,
  entryPoints: ['src/cli.ts'],
  outfile: 'dist/cli.js',
  banner: { js: '#!/usr/bin/env node' },
});
execFileSync(
  'node_modules/.bin/tsc',
  [
    '-p',
    'tsconfig.build.json',
    '--noEmit',
    'false',
    '--declaration',
    '--emitDeclarationOnly',
    '--outDir',
    'dist',
  ],
  { stdio: 'inherit' },
);

// 型定義の相対 import に .js を付ける（NodeNext の利用者が型を解決できるように。ソースは拡張子なしで書く）
for (const f of readdirSync('dist').filter((n) => n.endsWith('.d.ts'))) {
  const p = `dist/${f}`;
  writeFileSync(p, readFileSync(p, 'utf8').replace(/(from\s+'\.\/[\w-]+)'/g, "$1.js'"));
}
