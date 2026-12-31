import { createScene } from '@mirai/site-schema';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SITE_STRINGS } from '../strings';
import type { EarlyModels } from './ahead';
import type { EngineCallbacks } from './engine';
import type { SceneBlockProps } from './SceneBlock';

/*
 * What a visitor meets around the 3D: the button that starts it, where the keyboard is, what a screen reader says.
 * There is no DOM here, so the hooks are played by hand: every state of the page is kept in `pages`.
 */
type Slot = { value?: unknown; deps?: unknown[]; stop?: void | (() => void) };
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  at: 0,
  effects: [] as (() => void)[],
  changed: () => {},
}));
vi.mock('react', async (original) => {
  const next = (first: () => object) => (hooks.slots[hooks.at++] ??= first()) as never;
  return {
    ...(await original<typeof import('react')>()),
    useContext: () => null,
    useRef: (current: unknown) => next(() => ({ current })),
    useState(first: unknown) {
      const slot: Slot = next(() => ({ value: first }));
      const set = (to: unknown) => {
        const value = typeof to === 'function' ? to(slot.value) : to;
        if (Object.is(value, slot.value)) return;
        slot.value = value;
        hooks.changed();
      };
      return [slot.value, set];
    },
    useEffect(run: () => void | (() => void), deps: unknown[]) {
      const slot: Slot = next(() => ({}));
      if (slot.deps && deps.every((d, i) => Object.is(d, slot.deps![i]))) return;
      slot.deps = deps;
      hooks.effects.push(() => {
        slot.stop?.();
        slot.stop = run();
      });
    },
  };
});

const engines: {
  heard: EngineCallbacks;
  early: EarlyModels;
  visible: boolean;
  gone: boolean;
}[] = [];
let broken = false;
/** The script of a published page, which names the files of the 3D. */
let script: { dataset: { sceneFiles: string } } | null = null;
vi.mock('./engine', () => ({
  breath: async () => {},
  createEngine: (_: unknown, __: unknown, heard: EngineCallbacks, early: EarlyModels) => {
    if (broken) throw new TypeError('Failed to fetch dynamically imported module');
    const engine = { heard, early, visible: true, gone: false };
    engines.push(engine);
    return {
      setVisible(v: boolean) {
        engine.visible = v;
      },
      setStep() {},
      update() {},
      dispose: () => (engine.gone = true),
    };
  },
}));

interface Props {
  className?: string;
  children?: ReactNode;
  ref?: { current: unknown };
  tabIndex?: number;
  disabled?: boolean;
  'aria-disabled'?: boolean;
  'aria-live'?: string;
  'data-overlay'?: string;
  'data-scene-state'?: string;
  onClick?(): void;
  onFocus?(e?: object): void;
  onBlur?(e?: object): void;
}
const elements = (node: ReactNode): ReactElement<Props>[] =>
  Children.toArray(node).flatMap((el) =>
    isValidElement<Props>(el) ? [el, ...elements(el.props.children)] : [],
  );
const text = (node: ReactNode): string =>
  Children.toArray(node)
    .map((n) => (isValidElement<{ children?: ReactNode }>(n) ? text(n.props.children) : String(n)))
    .join('');
const settle = () => new Promise((done) => setTimeout(done, 20));
const S = SITE_STRINGS.ja.scene;

/** Opens the page of a visitor whose 3D is drawn by a chip, or by the processor: then it waits to be asked. */
async function open(
  draws: 'chip' | 'processor',
  more: Partial<SceneBlockProps> = {},
  storage = new Map<string, string>(),
) {
  vi.resetModules();
  Object.assign(hooks, { slots: [], at: 0, effects: [] });
  engines.length = 0;
  broken = false;
  const page = { focus: 'body', online: true };
  const listen = { addEventListener() {}, removeEventListener() {} };
  const name = draws === 'chip' ? 'Apple GPU' : 'SwiftShader';
  let seen!: (e: { isIntersecting: boolean }[]) => void;
  vi.stubGlobal('document', {
    ...listen,
    readyState: 'complete',
    documentElement: { dataset: {} },
    body: 'body',
    get activeElement() {
      return page.focus;
    },
    createElement: () => ({
      getContext: () => ({ getExtension: () => null, getParameter: () => name }),
    }),
    querySelector: () => script,
    head: { append() {} },
  });
  vi.stubGlobal('window', {
    ...listen,
    requestIdleCallback: (run: () => void) => run(),
    matchMedia: () => ({ matches: false, ...listen }),
  });
  vi.stubGlobal('navigator', {
    get onLine() {
      return page.online;
    },
  });
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(tell: typeof seen) {
        seen = tell;
      }
      observe() {
        seen([{ isIntersecting: true }]);
      }
      disconnect() {}
    },
  );

  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  const { SceneBlock } = await import('./SceneBlock');
  const { reloadFor3d } = await import('./graphics');
  const props: SceneBlockProps = {
    scene: createScene('product_turntable', '椅子'),
    modelUrl: null,
    posterUrl: '/poster.png',
    illustrative: false,
    hotspotHrefs: {},
    colors: { primary: '#334455', surface: '#ffffff', text: '#111111' },
    preview: false,
    strings: S,
    reload: reloadFor3d,
    ...more,
  };
  let place: string | undefined;
  const pages: { state: string; button: string | null; busy: boolean; news: string }[] = [];
  let parts: ReturnType<typeof elements> = [];
  const part = (name: string) => parts.find((el) => el.props.className?.includes(name));
  let due = false;
  function draw() {
    due = false;
    hooks.at = 0;
    parts = elements(SceneBlock(props));
    const button = part('site-scene__button--start');
    // What has the focus and leaves the page, or can no longer have it, loses it
    if (page.focus === 'button' && (!button || button.props.disabled)) page.focus = 'body';
    if (page.focus === 'stage' && part('site-scene__stage')!.props.tabIndex === undefined)
      page.focus = 'body';
    const list = part('site-scene__hotspots');
    if (page.focus.startsWith('link') && list!.props['data-overlay'] !== place) page.focus = 'body';
    place = list?.props['data-overlay'];
    const links = elements(list).filter((el) => el.type === 'a');
    for (const el of parts) {
      const at = el === part('site-scene__stage') ? 'stage' : 'other';
      if (el.props.ref)
        el.props.ref.current ??= {
          closest: () => null,
          querySelectorAll: () =>
            links.map((_, i) => ({ focus: () => (page.focus = `link ${i}`) })),
          focus: () => (page.focus = at),
        };
    }
    pages.push({
      state: parts[0]!.props['data-scene-state']!,
      button: button ? text(button) : null,
      busy: !!button?.props['aria-disabled'],
      news: text(parts.find((el) => el.type === 'p' && el.props['aria-live'])),
    });
    hooks.effects.splice(0).forEach((run) => run());
  }
  hooks.changed = () => {
    if (!due) queueMicrotask(draw);
    due = true;
  };
  draw();
  await settle();
  return {
    page,
    pages,
    reload,
    storage,
    now: () => pages.at(-1)!,
    see: (isIntersecting: boolean) => seen([{ isIntersecting }]),
    /** Goes to one of the links in the 3D. */
    async visit(i: number) {
      page.focus = `link ${i}`;
      const links = Array.from({ length: 3 }, (_, n) => ({ contains: (to: number) => to === n }));
      const currentTarget = { querySelectorAll: () => links };
      part('site-scene__hotspots')!.props.onFocus!({ target: i, currentTarget });
      await settle();
    },
    /** Goes to the button without pressing it. */
    reach() {
      page.focus = 'button';
      part('site-scene__button--start')!.props.onFocus?.();
    },
    /** Goes on from the button. */
    leave(to: string) {
      page.focus = to;
      part('site-scene__button--start')!.props.onBlur?.();
    },
    /** Presses the button with the keyboard. */
    async press() {
      page.focus = 'button';
      pages.length = 0;
      part('site-scene__button--start')!.props.onClick!();
      await settle();
    },
    async hear(what: 'onReady' | 'onLost' | 'onModelError') {
      engines.at(-1)!.heard[what]!(undefined);
      await settle();
    },
  };
}
afterEach(() => vi.unstubAllGlobals());

describe('3D that a visitor asks for', () => {
  it('keeps its button and the keyboard until it is there, and says that it is loading', async () => {
    const it = await open('processor');
    expect(it.now()).toEqual({ state: 'fallback', button: S.start, busy: false, news: '' });
    await it.press();
    expect(it.pages.map((p) => p.button)).not.toContain(null);
    expect(it.now()).toEqual({ state: 'loading', button: S.start, busy: true, news: S.loading });
    expect(it.page.focus).toBe('button');
    await it.hear('onReady');
    expect(it.now()).toEqual({ state: 'ready', button: null, busy: false, news: '' });
    expect(it.page.focus).toBe('stage');
  });

  it('leaves the keyboard alone when the reader has gone on meanwhile', async () => {
    const it = await open('processor');
    await it.press();
    it.page.focus = 'field';
    await it.hear('onReady');
    expect(it.now().state).toBe('ready');
    expect(it.page.focus).toBe('field');
  });

  it('can be asked for again after it failed, in a page that is loaded anew', async () => {
    const it = await open('processor');
    broken = true;
    await it.press();
    expect(it.pages.map((p) => p.button)).not.toContain(null);
    expect(it.now()).toEqual({ state: 'fallback', button: S.again, busy: false, news: S.failed });
    expect(it.page.focus).toBe('button');
    expect(it.reload).not.toHaveBeenCalled();
    await it.press();
    expect(it.reload).toHaveBeenCalledTimes(1);
    expect(it.now()).toMatchObject({ busy: true, news: S.loading });
    // The new page goes on by itself, and with the keyboard where it was
    const next = await open('processor', {}, it.storage);
    expect(next.now()).toEqual({ state: 'loading', button: S.start, busy: true, news: S.loading });
    await next.hear('onReady');
    expect(next.page.focus).toBe('stage');
    // Later pages of the tab start by themselves as well, but nobody pressed anything there
    const later = await open('processor', {}, it.storage);
    expect(later.now()).toEqual({ state: 'loading', button: null, busy: false, news: '' });
    expect(later.reload).not.toHaveBeenCalled();
    await later.hear('onReady');
    expect(later.page.focus).toBe('body');
  });

  it('never trades the page for an error of the browser while there is no connection', async () => {
    const it = await open('processor');
    broken = true;
    await it.press();
    it.page.online = false;
    await it.press();
    expect(it.reload).not.toHaveBeenCalled();
    expect(it.now()).toMatchObject({ button: S.again, busy: false, news: S.failed });
    it.page.online = true;
    await it.press();
    expect(it.reload).toHaveBeenCalledTimes(1);
  });

  it('starts again in place on pages of voxigon, where unsaved work may be', async () => {
    const it = await open('chip', { preview: true, reload: undefined });
    broken = true;
    await it.hear('onLost');
    await it.press();
    expect(it.now()).toMatchObject({ state: 'fallback', button: S.again, news: S.failed });
    broken = false;
    await it.press();
    await it.hear('onReady');
    expect(it.now()).toEqual({ state: 'ready', button: null, busy: false, news: '' });
  });
});

describe('a model on a published page', () => {
  it('is asked for once the visitor starts the 3D, not before, and handed to the engine', async () => {
    const answer = new ArrayBuffer(8);
    const ask = vi.fn(async () => ({ ok: true, arrayBuffer: async () => answer }));
    script = { dataset: { sceneFiles: '/engine.js' } };
    vi.stubGlobal('fetch', ask);
    const it = await open('processor', { modelUrl: '/chair.glb' });
    expect(ask).not.toHaveBeenCalled();
    await it.press();
    expect(ask.mock.calls).toEqual([
      ['/chair.glb', { credentials: 'same-origin', priority: 'low' }],
    ]);
    expect(await engines[0]!.early.get('/chair.glb')).toBe(answer);
    script = null;
  });
});

describe('links in the 3D', () => {
  const scene = createScene('spatial_exhibit', '展示');
  const hrefs = Object.fromEntries(scene.hotspots!.map((h) => [h.id, `/${h.id}`]));

  it('keep the keyboard when they move onto the 3D and off it again', async () => {
    const it = await open('chip', { scene, hotspotHrefs: hrefs });
    await it.visit(1);
    await it.hear('onReady');
    expect(it.page.focus).toBe('link 1');
    await it.hear('onLost');
    expect(it.page.focus).toBe('link 1');
    // A link behind the subject cannot take it. Then the reader goes on somewhere else
    it.page.focus = 'field';
    await it.hear('onReady');
    expect(it.page.focus).toBe('field');
  });
});

describe('3D whose graphics context is gone', () => {
  it('comes back by itself with the context, and says so', async () => {
    const it = await open('chip');
    await it.hear('onReady');
    expect(it.now()).toEqual({ state: 'ready', button: null, busy: false, news: '' });
    it.page.focus = 'stage';
    await it.hear('onLost');
    expect(it.now()).toEqual({ state: 'fallback', button: S.again, busy: false, news: S.failed });
    expect(it.page.focus).toBe('stage');
    await it.hear('onReady');
    expect(it.now()).toEqual({ state: 'ready', button: null, busy: false, news: S.shown });
    expect(it.page.focus).toBe('stage');
    expect(engines).toHaveLength(1);
    expect(engines[0]!.visible).toBe(true);
  });

  it('takes the keyboard from its button, which goes away then', async () => {
    const it = await open('chip');
    await it.hear('onReady');
    await it.hear('onLost');
    it.reach();
    await it.hear('onReady');
    expect(it.now()).toMatchObject({ state: 'ready', button: null });
    expect(it.page.focus).toBe('stage');
    // But not from somebody who has only passed by
    for (const place of ['field', 'body']) {
      await it.hear('onLost');
      it.reach();
      it.leave(place);
      await it.hear('onReady');
      expect(it.page.focus).toBe(place);
    }
  });

  it('starts anew in the same page when somebody does not want to wait for that', async () => {
    const it = await open('chip');
    await it.hear('onReady');
    await it.hear('onLost');
    await it.press();
    expect(it.reload).not.toHaveBeenCalled();
    expect(engines.map((e) => e.gone)).toEqual([true, false]);
    await it.hear('onReady');
    expect(it.now()).toEqual({ state: 'ready', button: null, busy: false, news: '' });
    expect(it.page.focus).toBe('stage');
  });
});

describe('the engine', () => {
  it('draws only while its picture can be seen', async () => {
    const it = await open('chip');
    it.see(false);
    await it.hear('onReady');
    expect(engines[0]!.visible).toBe(false);
    it.see(true);
    expect(engines[0]!.visible).toBe(true);
  });

  it('rests behind the picture that stands in for a broken model, which can be asked for again', async () => {
    const it = await open('chip', { modelUrl: '/chair.glb' });
    await it.hear('onModelError');
    await it.hear('onReady');
    expect(it.now()).toEqual({ state: 'fallback', button: S.again, busy: false, news: S.failed });
    expect(engines[0]!.visible).toBe(false);
    it.see(false);
    it.see(true);
    expect(engines[0]!.visible).toBe(false);
    await it.press();
    expect(it.reload).toHaveBeenCalledTimes(1);
  });

  it('shows the shape that stands in for a broken model where there is no picture', async () => {
    const it = await open('chip', { modelUrl: '/chair.glb', posterUrl: null });
    await it.hear('onModelError');
    await it.hear('onReady');
    expect(it.now()).toMatchObject({ state: 'ready', button: null, news: '' });
    expect(engines[0]!.visible).toBe(true);
  });
});
