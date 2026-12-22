import { afterEach, describe, expect, it, vi } from 'vitest';

interface Machine {
  /** The name of what draws. Without it there is no WebGL. */
  renderer?: string;
  /** The browser itself says that WebGL is slow here. */
  slow?: boolean;
  saveData?: boolean;
  quality?: string;
  storage?: Map<string, string> | 'blocked';
}
const CHIP = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)';
const SOFTWARE = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)';

/** A page that was just opened on this machine. */
async function open({ renderer, slow, saveData, quality, storage = new Map() }: Machine) {
  vi.resetModules();
  const release = vi.fn();
  const getContext = vi.fn((_kind: string, o?: { failIfMajorPerformanceCaveat?: boolean }) => {
    if (!renderer || (slow && o?.failIfMajorPerformanceCaveat)) return null;
    return {
      getExtension: (name: string) =>
        name === 'WEBGL_lose_context'
          ? { loseContext: release }
          : { UNMASKED_RENDERER_WEBGL: 37446 },
      getParameter: () => renderer,
    };
  });
  const refuse = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  };
  vi.stubGlobal('document', {
    documentElement: { dataset: quality ? { voxigonQuality: quality } : {} },
    createElement: () => ({ getContext }),
  });
  vi.stubGlobal('navigator', saveData === undefined ? {} : { connection: { saveData } });
  vi.stubGlobal(
    'sessionStorage',
    storage === 'blocked'
      ? { getItem: refuse, setItem: refuse }
      : {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => storage.set(key, value),
        },
  );
  return { ...(await import('./graphics')), getContext, release };
}

afterEach(() => vi.unstubAllGlobals());

describe('what draws the 3D', () => {
  it('starts by itself on a graphics chip, and looks only once', async () => {
    const page = await open({ renderer: CHIP });
    expect(page.graphics()).toBe('chip');
    expect(page.startsByItself()).toBe(true);
    expect(page.getContext).toHaveBeenCalledTimes(1);
    expect(page.release).toHaveBeenCalledTimes(1);
  });

  it('waits where the processor draws, whether the name or the browser says so', async () => {
    for (const machine of [{ renderer: SOFTWARE }, { renderer: CHIP, slow: true }]) {
      const page = await open(machine);
      expect(page.graphics()).toBe('processor');
      expect(page.startsByItself()).toBe(false);
    }
  });

  it('knows when there is no WebGL', async () => {
    const page = await open({});
    expect(page.graphics()).toBe('none');
    expect(page.startsByItself()).toBe(false);
  });

  it('waits while data saving is on', async () => {
    expect((await open({ renderer: CHIP, saveData: true })).startsByItself()).toBe(false);
    expect((await open({ renderer: CHIP, saveData: false })).startsByItself()).toBe(true);
  });

  it('starts on the following pages, too, once somebody has asked for it', async () => {
    const storage = new Map<string, string>();
    const first = await open({ renderer: SOFTWARE, storage });
    first.askFor3d();
    expect(first.startsByItself()).toBe(true);
    expect((await open({ renderer: SOFTWARE, storage })).startsByItself()).toBe(true);
    expect((await open({ renderer: SOFTWARE })).startsByItself()).toBe(false);
  });

  it('works without storage', async () => {
    const page = await open({ renderer: SOFTWARE, storage: 'blocked' });
    expect(page.startsByItself()).toBe(false);
    page.askFor3d();
    expect(page.startsByItself()).toBe(true);
  });

  it('does not ask where the level of detail is given', async () => {
    const page = await open({ renderer: SOFTWARE, quality: 'high' });
    expect(page.startsByItself()).toBe(true);
    expect(page.getContext).not.toHaveBeenCalled();
  });
});
