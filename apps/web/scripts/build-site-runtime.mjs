// 公開版の実行ファイル（3D演出の枠だけを動かす小さな JavaScript）・スタイル・three.js のデコーダーを
// dist/site-runtime にまとめる。ファイル名は内容のハッシュを含み、公開ビルドがストレージへ写して
// 公開版ごとに固定する（アプリを更新しても、公開済みのページは自分の版を使い続ける）。
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';
import { basisWithoutEval } from './basis-without-eval.mjs';

const out = process.argv[2] ?? 'dist/site-runtime';
const require = createRequire(import.meta.url);
const threeRoot = path.resolve(path.dirname(require.resolve('three')), '..');
const threeVersion = JSON.parse(
  await readFile(path.join(threeRoot, 'package.json'), 'utf8'),
).version;

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const result = await build({
  entryPoints: { site: 'src/site-runtime/main.tsx', style: 'src/site-runtime/style.css' },
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2020', 'chrome100', 'safari15', 'firefox100'],
  jsx: 'automatic',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  entryNames: '[name]-[hash]',
  chunkNames: 'chunks/[name]-[hash]',
  assetNames: 'assets/[name]-[hash]',
  outdir: out,
  metafile: true,
  tsconfig: 'tsconfig.json',
  logLevel: 'warning',
});

// デコーダー（Draco・Basis）。中身のハッシュをディレクトリ名に入れる
const libs = path.join(threeRoot, 'examples/jsm/libs');
const tmp = path.join(out, '.vendor');
for (const [from, to] of [
  ['draco/gltf/draco_decoder.js', 'draco/draco_decoder.js'],
  ['draco/gltf/draco_decoder.wasm', 'draco/draco_decoder.wasm'],
  ['draco/gltf/draco_wasm_wrapper.js', 'draco/draco_wasm_wrapper.js'],
  ['basis/basis_transcoder.js', 'basis/basis_transcoder.js'],
  ['basis/basis_transcoder.wasm', 'basis/basis_transcoder.wasm'],
]) {
  await mkdir(path.dirname(path.join(tmp, to)), { recursive: true });
  await cp(path.join(libs, from), path.join(tmp, to));
}
// 公開ページの CSP は文字列からの関数の生成を許可しないため、使わない形に置き換える
const basis = path.join(tmp, 'basis/basis_transcoder.js');
await writeFile(basis, basisWithoutEval(await readFile(basis, 'utf8')));
await cp(path.join(threeRoot, 'LICENSE'), path.join(tmp, 'LICENSE-three.txt'));

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...(await walk(p)));
    else files.push(p);
  }
  return files.sort();
}
const vh = createHash('sha256');
for (const f of await walk(tmp)) {
  vh.update(path.relative(tmp, f));
  vh.update(await readFile(f));
}
const vendorDir = `vendor/three-${threeVersion}-${vh.digest('hex').slice(0, 10)}`;
await mkdir(path.join(out, 'vendor'), { recursive: true });
await cp(tmp, path.join(out, vendorDir), { recursive: true });
await rm(tmp, { recursive: true, force: true });

const TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
};
const outputs = Object.entries(result.metafile.outputs);
const entry = (name, ext) => {
  const found = outputs.find(
    ([file, o]) => file.endsWith(ext) && o.entryPoint && path.basename(file).startsWith(`${name}-`),
  );
  if (!found) throw new Error(`entry not found: ${name}${ext}`);
  return path.relative(out, found[0]).split(path.sep).join('/');
};
// A browser learns what a file needs only after it has read the file. The pages name everything, so that it comes at once
const relative = (file) => path.relative(out, file).split(path.sep).join('/');
function withImports(file, all = new Set()) {
  if (all.has(file)) return all;
  all.add(file);
  for (const i of result.metafile.outputs[file].imports)
    if (i.kind === 'import-statement') withImports(i.path, all);
  return all;
}
const builtFrom = (source) => {
  const found = outputs.find(([, o]) => o.entryPoint === source);
  if (!found) throw new Error(`not built as a file of its own: ${source}`);
  return found[0];
};
const first = withImports(builtFrom('src/site-runtime/main.tsx'));
const part = (source) =>
  [...withImports(builtFrom(`src/site-renderer/scene/${source}`))]
    .filter((file) => !first.has(file))
    .map(relative);
const files = [];
for (const f of await walk(out)) {
  const rel = path.relative(out, f).split(path.sep).join('/');
  const contentType = TYPES[path.extname(f)];
  if (!contentType) throw new Error(`unknown file type: ${rel}`);
  const body = await readFile(f);
  files.push({
    path: rel,
    contentType,
    size: (await stat(f)).size,
    sha256: createHash('sha256').update(body).digest('hex'),
  });
}
const manifest = {
  version: 1,
  three: threeVersion,
  script: entry('site', '.js'),
  imports: [...first].map(relative).filter((file) => file !== entry('site', '.js')),
  parts: {
    engine: part('engine.ts'),
    models: part('model-files.ts'),
    catalog: part('catalog/index.ts'),
    pictures: part('catalog/pictures.ts'),
    still: part('placeholder.ts'),
  },
  styles: [entry('style', '.css')],
  vendorBase: `${vendorDir}/`,
  files,
};
await writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
const total = files.reduce((n, f) => n + f.size, 0);
console.log(`site runtime: ${files.length} files, ${(total / 1024).toFixed(0)} KiB -> ${out}`);
