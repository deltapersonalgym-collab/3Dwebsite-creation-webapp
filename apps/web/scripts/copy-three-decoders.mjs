// three.js の圧縮形式デコーダー（Draco・Basis/KTX2）を public/vendor へ配置する。
// 依存パッケージの版と一致させるため、コミットせずビルド・開発起動のたびにコピーする。
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { basisWithoutEval } from './basis-without-eval.mjs';

const require = createRequire(import.meta.url);
// three は package.json を exports していないため、本体の位置から2階層上をパッケージの根とする
const threeRoot = path.resolve(path.dirname(require.resolve('three')), '..');
const libs = path.join(threeRoot, 'examples/jsm/libs');
const out = 'public/vendor/three';

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const [from, to] of [
  ['draco/gltf', 'draco'],
  ['basis', 'basis'],
]) {
  await cp(path.join(libs, from), path.join(out, to), { recursive: true });
}
// 管理画面の CSP は文字列からの関数の生成を許可しないため、使わない形に置き換える
const basis = path.join(out, 'basis/basis_transcoder.js');
await writeFile(basis, basisWithoutEval(await readFile(basis, 'utf8')));
await cp(path.join(threeRoot, 'LICENSE'), path.join(out, 'LICENSE-three.txt'));
console.log(`three.js decoders copied to ${out}`);
