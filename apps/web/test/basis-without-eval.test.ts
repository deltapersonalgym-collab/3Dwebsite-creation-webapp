import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { basisWithoutEval } from '../scripts/basis-without-eval.mjs';

const require = createRequire(import.meta.url);
const basis = path.join(path.dirname(require.resolve('three')), '../examples/jsm/libs/basis');
const original = readFileSync(path.join(basis, 'basis_transcoder.js'), 'utf8');
const wasmBinary = readFileSync(path.join(basis, 'basis_transcoder.wasm'));

interface Ktx2File {
  isValid(): boolean;
  isUASTC(): boolean;
  isETC1S(): boolean;
  getWidth(): number;
  getLevels(): number;
  getHasAlpha(): number;
  startTranscoding(): number;
  getImageLevelInfo(mip: number, layer: number, face: number): { origWidth: number };
  getImageTranscodedSizeInBytes(mip: number, layer: number, face: number, format: number): number;
  transcodeImage(
    dst: Uint8Array,
    mip: number,
    layer: number,
    face: number,
    format: number,
    unused: number,
    c0: number,
    c1: number,
  ): number;
  close(): void;
  delete(): void;
}
interface Basis {
  initializeBasis(): void;
  KTX2File: new (data: Uint8Array) => Ktx2File;
}

/** Runs the file in a context of its own. `strings: false` is what a page without 'unsafe-eval' does */
async function load(source: string, strings: boolean): Promise<Basis> {
  const context = vm.createContext(
    { WebAssembly, Uint8Array, TextDecoder, console, self: {} },
    { codeGeneration: { strings, wasm: true } },
  );
  const BASIS = vm.runInContext(`${source}\nBASIS`, context) as (m: object) => Promise<unknown>;
  const m = { wasmBinary: new Uint8Array(wasmBinary) };
  await BASIS(m);
  return m as unknown as Basis;
}

/** The two textures of the test model: ETC1S and UASTC */
function textures(): Uint8Array[] {
  const glb = readFileSync(path.join(import.meta.dirname, '../e2e/fixtures/models/compressed.glb'));
  const jsonLength = glb.readUInt32LE(12);
  const gltf = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8')) as {
    images: { bufferView: number }[];
    bufferViews: { byteOffset: number; byteLength: number }[];
  };
  const bin = glb.subarray(20 + jsonLength + 8);
  return gltf.images.map((i) => {
    const v = gltf.bufferViews[i.bufferView]!;
    return new Uint8Array(bin.subarray(v.byteOffset, v.byteOffset + v.byteLength));
  });
}

function transcode(module: Basis, data: Uint8Array) {
  const RGBA32 = 13;
  const file = new module.KTX2File(data);
  const levels = file.getLevels();
  expect([file.isValid(), !!file.startTranscoding()]).toEqual([true, true]);
  const images = Array.from({ length: levels }, (_, mip) => {
    const dst = new Uint8Array(file.getImageTranscodedSizeInBytes(mip, 0, 0, RGBA32));
    expect(file.transcodeImage(dst, mip, 0, 0, RGBA32, 0, -1, -1)).toBeTruthy();
    return { width: file.getImageLevelInfo(mip, 0, 0).origWidth, rgba: Buffer.from(dst) };
  });
  const info = [file.isETC1S(), file.isUASTC(), file.getWidth(), file.getHasAlpha()].map(Number);
  file.close();
  file.delete();
  return { info, images };
}

describe('Basis (KTX2) transcoder without functions built from strings', () => {
  it('the original cannot run under our policy, the replaced one can', async () => {
    await expect(load(original, false)).rejects.toThrow(/Code generation from strings/);
    const m = await load(basisWithoutEval(original), false);
    m.initializeBasis();
    expect(m.KTX2File).toBeDefined();
  });

  it('gives the same pixels as the original for both texture formats', async () => {
    const before = await load(original, true);
    const after = await load(basisWithoutEval(original), false);
    before.initializeBasis();
    after.initializeBasis();
    const files = textures();
    expect(files).toHaveLength(2);
    for (const [i, data] of files.entries()) {
      const expected = transcode(before, data);
      expect(expected.info).toEqual([i === 0 ? 1 : 0, i === 1 ? 1 : 0, 64, 0]);
      expect(expected.images.map((x) => x.width)).toEqual([64, 32, 16, 8, 4, 2, 1]);
      expect(new Set(expected.images[0]!.rgba).size).toBeGreaterThan(2);
      expect(transcode(after, data)).toEqual(expected);
    }
  });

  it('a wrong number of arguments is still an error', async () => {
    const m = await load(basisWithoutEval(original), false);
    m.initializeBasis();
    const file = new m.KTX2File(textures()[0]!);
    expect(() => (file.getImageLevelInfo as (mip: number) => unknown)(0)).toThrow(
      /called with 1 arguments, expected 3/,
    );
    file.close();
    file.delete();
  });

  it('stops the build when three.js ships a different file', () => {
    expect(() => basisWithoutEval('var BASIS = 1;')).toThrow(/has changed/);
    expect(() => basisWithoutEval(`${original}\nnew Function('1')`)).toThrow(/still builds/);
  });
});
