import { createScene, newId, type SceneObject } from '@mirai/site-schema';
import { Mesh, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTestGlb } from '../../../test/glb';
import { assetKey } from './assets';

const CHAIR = 'https://hana.example/_m/a/chair.glb';
const LAMP = 'https://hana.example/_m/a/lamp.glb';
const SCRIPTS = ['/_m/r/chunks/engine-1.js', '/_m/r/chunks/model-files-1.js'];

/** What the page has asked for, in order, and the scripts it has put into its head. */
let asked: string[] = [];
let scripts: Record<string, unknown>[] = [];
/** How the server answers, by address. Everything else is a model. */
let answers: Record<string, () => Promise<unknown>> = {};
let unhandled: unknown[] = [];
const hear = (reason: unknown) => void unhandled.push(reason);
const settle = () => new Promise((done) => setTimeout(done, 20));

const file = () => {
  const glb = buildTestGlb({ shape: 'box' });
  // Without a body three.js reads the answer in one go
  const data = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  return { ok: true, status: 200, arrayBuffer: async () => data };
};

/** A published page, or one of voxigon, where the bundler names the scripts. */
function page(names: string | null = SCRIPTS.join(' ')) {
  vi.stubGlobal('document', {
    documentElement: { dataset: {} },
    querySelector: () => names && { dataset: { sceneFiles: names } },
    createElement: (tag: string) => ({ tag }),
    head: { append: (script: Record<string, unknown>) => void scripts.push(script) },
  });
  const asset = { assetId: 'lamp' };
  const lamp: SceneObject = {
    id: newId('object'),
    source: { kind: 'model', asset },
    position: [1, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
  const scene = { ...createScene('product_turntable', '椅子'), objects: [lamp] };
  return { scene, modelUrl: CHAIR, assets: { [assetKey(asset)]: LAMP } };
}
async function open(early: Map<string, Promise<ArrayBuffer>>) {
  const { AssetLoader } = await import('./loader');
  return new AssetLoader({ extensions: { has: () => false } } as unknown as WebGLRenderer, early);
}
const meshes = (root: { traverse(see: (o: unknown) => void): void }) => {
  let n = 0;
  root.traverse((o) => (n += o instanceof Mesh ? 1 : 0));
  return n;
};

beforeEach(() => {
  vi.resetModules();
  [asked, scripts, answers, unhandled] = [[], [], {}, []];
  vi.stubGlobal('fetch', (what: string | Request) => {
    const url = typeof what === 'string' ? what : what.url;
    asked.push(url);
    return answers[url]?.() ?? Promise.resolve(file());
  });
  process.on('unhandledRejection', hear);
});
afterEach(async () => {
  await settle();
  process.off('unhandledRejection', hear);
  vi.unstubAllGlobals();
  expect(unhandled).toEqual([]);
});

describe('the files of the 3D on a published page', () => {
  it('are asked for at once, the models by the page itself', async () => {
    const { askAhead } = await import('./ahead');
    const early = askAhead(page());
    // No links that preload: Safari would load a model twice, and never ask again for a script that got lost
    expect(scripts).toEqual(
      SCRIPTS.map((src) => ({ tag: 'script', type: 'module', src, fetchPriority: 'high' })),
    );
    expect(asked).toEqual([CHAIR, LAMP]);
    expect([...early.keys()]).toEqual([CHAIR, LAMP]);
    // A second 3D of the page, or a second try, finds them in the browser's own cache
    expect(askAhead(page()).size).toBe(0);
    expect(asked).toHaveLength(2);
  });

  it('are left to the bundler on the pages of voxigon', async () => {
    const { askAhead } = await import('./ahead');
    expect(askAhead(page(null)).size).toBe(0);
    expect([scripts, asked]).toEqual([[], []]);
  });
});

describe('a model that the page has asked for', () => {
  it('is read from that answer, which is not kept', async () => {
    const { askAhead } = await import('./ahead');
    const early = askAhead(page());
    const loader = await open(early);
    // Two objects may show the same model
    const [one, two] = await Promise.all([loader.model(CHAIR), loader.model(CHAIR)]);
    expect([meshes(one.root), meshes(two.root)]).toEqual([1, 1]);
    expect([...early.keys()]).toEqual([LAMP]);
    expect(meshes((await loader.model(LAMP)).root)).toBe(1);
    expect(early.size).toBe(0);
    expect(asked).toEqual([CHAIR, LAMP]);
  });

  it('is asked for once more in the usual way if that failed', async () => {
    const { askAhead } = await import('./ahead');
    let times = 0;
    const gone = () => Promise.reject(new TypeError('Load failed'));
    answers[CHAIR] = () => (times++ === 0 ? gone() : Promise.resolve(file()));
    answers[LAMP] = () => Promise.resolve({ ok: false, status: 404, statusText: 'Not Found' });
    const early = askAhead(page());
    await settle();
    const loader = await open(early);
    expect(meshes((await loader.model(CHAIR)).root)).toBe(1);
    await expect(loader.model(LAMP)).rejects.toThrow('404');
    expect(asked).toEqual([CHAIR, LAMP, CHAIR, LAMP]);
  });

  it('is not asked for again when the file is broken', async () => {
    const { askAhead } = await import('./ahead');
    const broken = { ...file(), arrayBuffer: async () => new TextEncoder().encode('{}').buffer };
    answers[CHAIR] = () => Promise.resolve(broken);
    const loader = await open(askAhead(page()));
    await expect(loader.model(CHAIR)).rejects.toThrow();
    expect(asked).toEqual([CHAIR, LAMP]);
  });

  it('may fail unheard when nobody uses it, and is let go with the 3D', async () => {
    const { askAhead } = await import('./ahead');
    answers[CHAIR] = () => Promise.reject(new TypeError('Load failed'));
    const early = askAhead(page());
    const loader = await open(early);
    loader.dispose();
    expect(early.size).toBe(0);
  });

  it('is not loaded for a 3D that has gone away meanwhile', async () => {
    const { askAhead } = await import('./ahead');
    const loader = await open(askAhead(page()));
    // What reads the file is still on its way
    const model = loader.model(CHAIR);
    loader.dispose();
    await expect(model).rejects.toThrow('gone');
    expect(asked).toEqual([CHAIR, LAMP]);
  });
});
