import { createScene, newId, type SceneObject } from '@mirai/site-schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetKey } from './assets';
import { createEngine, type EngineSettings } from './engine';

// The engine with a graphics context that can be taken away. What it draws is not looked at here
const drawn = vi.hoisted(() => ({ frames: 0 }));
vi.mock('three', async (original) => {
  const three = await original<typeof import('three')>();
  class Renderer {
    domElement = Object.assign(new EventTarget(), {
      setAttribute() {},
      remove() {},
    });
    debug = {};
    shadowMap = {};
    private ratio = 1;
    getContext = () => ({ getExtension: () => null, getParameter: () => 'Apple GPU' });
    getPixelRatio = () => this.ratio;
    setPixelRatio = (ratio: number) => (this.ratio = ratio);
    getSize = (to: { set(x: number, y: number): unknown }) => to.set(300, 200);
    setSize() {}
    getClearAlpha = () => 0;
    setClearAlpha() {}
    clear() {}
    setRenderTarget() {}
    compileAsync = async () => {};
    render(scene: object) {
      // The shadow draws scenes of its own
      if (scene instanceof three.Scene) drawn.frames++;
    }
    dispose() {}
    forceContextLoss() {}
  }
  class PMREMGenerator {
    fromScene = () => ({ texture: new three.Texture() });
    dispose() {}
  }
  return { ...three, WebGLRenderer: Renderer, PMREMGenerator };
});

/** A scene that turns by itself. `take` and `give` are what the browser does. */
function start(more: Partial<EngineSettings> = {}) {
  let canvas!: EventTarget;
  const host = {
    clientWidth: 300,
    clientHeight: 200,
    prepend: (el: EventTarget) => (canvas = el),
    querySelector: () => null,
  };
  /** What it says, and how much was drawn by then. */
  const heard: [string, number][] = [];
  const scene = createScene('product_turntable', '椅子');
  const engine = createEngine(
    host as unknown as HTMLElement,
    {
      scene: { ...scene, motion: { ...scene.motion, autoRotate: true, rotateSpeed: 4 } },
      narrow: false,
      motion: true,
      colors: { primary: '#334455', surface: '#ffffff', text: '#111111' },
      modelUrl: null,
      ...more,
    },
    {
      onReady: () => heard.push(['ready', drawn.frames]),
      onLost: () => heard.push(['lost', drawn.frames]),
      onMissing: () => heard.push(['missing', drawn.frames]),
      onModelError: () => heard.push(['broken', drawn.frames]),
    },
  );
  const event = (name: string) => () => canvas.dispatchEvent(new Event(name, { cancelable: true }));
  /** How many pictures are drawn in a while. */
  const frames = async (ms = 400) => {
    const before = drawn.frames;
    await vi.advanceTimersByTimeAsync(ms);
    return drawn.frames - before;
  };
  return {
    engine,
    heard,
    said: () => heard.map(([word]) => word),
    frames,
    take: event('webglcontextlost'),
    give: event('webglcontextrestored'),
  };
}
async function running() {
  const it = start();
  await vi.waitFor(() => expect(it.said()).toEqual(['ready']), { timeout: 10_000 });
  return it;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('document', { documentElement: { dataset: {} } });
  vi.stubGlobal('requestAnimationFrame', (run: (now: number) => void) =>
    setTimeout(() => run(performance.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a graphics context that the browser takes away', () => {
  it('is told, and so is its return, once there is a picture again', async () => {
    const it = await running();
    expect(await it.frames()).toBeGreaterThan(5);
    it.take();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(it.said()).toEqual(['ready', 'lost']);
    const [, gone] = it.heard[1]!;
    it.give();
    await vi.advanceTimersByTimeAsync(200);
    expect(it.said()).toEqual(['ready', 'lost', 'ready']);
    expect(it.heard[2]![1]).toBeGreaterThan(gone);
    expect(await it.frames()).toBeGreaterThan(5);
    it.engine.dispose();
  });

  it('is not worth a word when it comes back at once', async () => {
    const it = await running();
    it.take();
    await vi.advanceTimersByTimeAsync(1000);
    it.give();
    await vi.advanceTimersByTimeAsync(5000);
    expect(it.said()).not.toContain('lost');
    expect(await it.frames()).toBeGreaterThan(5);
    it.engine.dispose();
  });

  it('may be gone before the first picture, which then comes with the next one', async () => {
    const it = start();
    it.take();
    await vi.advanceTimersByTimeAsync(5000);
    expect(it.said()).toEqual(['lost']);
    it.give();
    await vi.waitFor(() => expect(it.said()).toEqual(['lost', 'ready']), { timeout: 10_000 });
    expect(await it.frames()).toBeGreaterThan(5);
    it.engine.dispose();
  });

  it('leaves nothing to draw with, so nothing is drawn', async () => {
    const it = await running();
    it.take();
    expect(await it.frames(5000)).toBe(0);
    // Hands and changes of the page do not wake it up either
    it.engine.nudge(10, 0);
    it.engine.setVisible(true);
    it.engine.setStep(0);
    expect(await it.frames()).toBe(0);
    it.engine.dispose();
  });

  it('rests out of sight, also when it comes back there', async () => {
    const it = await running();
    it.engine.setVisible(false);
    await it.frames();
    it.take();
    await vi.advanceTimersByTimeAsync(5000);
    it.give();
    await it.frames();
    expect(await it.frames()).toBe(0);
    it.engine.setVisible(true);
    expect(await it.frames()).toBeGreaterThan(5);
    it.engine.dispose();
  });
});

/*
 * The line is bad, the server has moved on, or the page is being left. Every browser reports what nobody has caught as
 * an error of the page, and Safari also while it leaves one.
 */
describe('a file of the 3D that does not arrive', () => {
  const unhandled: unknown[] = [];
  const hear = (reason: unknown) => void unhandled.push(reason);
  const lose = (...files: string[]) =>
    files.forEach((file) =>
      vi.doMock(file, () => {
        throw new TypeError('Importing a module script failed.');
      }),
    );
  beforeEach(() => {
    unhandled.length = 0;
    process.on('unhandledRejection', hear);
  });
  afterEach(() => {
    process.off('unhandledRejection', hear);
    for (const file of ['./catalog', './catalog/pictures', './placeholder']) vi.doUnmock(file);
  });
  /** What it says until there is a picture. */
  const said = async (more: Partial<EngineSettings>) => {
    const it = start(more);
    await vi.waitFor(() => expect(it.said()).toContain('ready'), { timeout: 10_000 });
    await vi.advanceTimersByTimeAsync(200);
    it.engine.dispose();
    return it.said();
  };

  const image = { assetId: 'photo' };
  const frame: SceneObject = {
    id: newId('object'),
    source: { kind: 'catalog', key: 'frame' },
    image,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
  const framed = {
    scene: { ...createScene('product_turntable', '額'), objects: [frame] },
    assets: { [assetKey(image)]: '/photo.webp' },
  };
  /** A picture whose loading ends as `end`. An error is told as an event. */
  const pictures = (end: 'load' | 'error') => {
    class Picture extends EventTarget {
      width = 4;
      height = 3;
      set src(_: string) {
        queueMicrotask(() => this.dispatchEvent(new Event(end)));
      }
    }
    vi.stubGlobal('document', {
      documentElement: { dataset: {} },
      createElementNS: () => new Picture(),
      createElement: () => ({ getContext: () => null }),
    });
  };

  it('may be a picture', async () => {
    pictures('load');
    expect(await said(framed)).toEqual(['ready']);
    pictures('error');
    expect(await said(framed)).toEqual(['missing', 'ready']);
    expect(unhandled).toEqual([]);
  });

  it('may be the one that draws something in the place of a picture', async () => {
    pictures('error');
    lose('./catalog/pictures');
    expect(new Set(await said(framed))).toEqual(new Set(['missing', 'ready']));
    expect(unhandled).toEqual([]);
  });

  it('may be the one with the objects, also with that for the stand of an exhibition', async () => {
    pictures('load');
    lose('./catalog');
    expect(await said(framed)).toEqual(['missing', 'ready']);
    const exhibition = createScene('spatial_exhibit', '展示');
    expect(await said({ scene: exhibition })).toEqual(['missing', 'ready']);
    expect(unhandled).toEqual([]);
  });

  it('is told when nothing is left to show', async () => {
    lose('./placeholder');
    expect(await said({})).toEqual(['broken', 'missing', 'ready']);
    expect(unhandled).toEqual([]);
  });
});
