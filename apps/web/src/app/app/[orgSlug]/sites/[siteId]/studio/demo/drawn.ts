/** Two frames: what has just been set is on the screen by then. */
const painted = () =>
  new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())));

const overlap = (a: DOMRect, b: DOMRect) =>
  a.top < b.bottom && a.bottom > b.top && a.left < b.right && a.right > b.left;

/** Waits for something to appear in an element. */
function until<T>(root: HTMLElement, signal: AbortSignal, find: () => T | null): Promise<T> {
  return new Promise((ok, no) => {
    const look = () => {
      const found = find();
      if (found === null) return;
      watch.disconnect();
      ok(found);
    };
    const watch = new MutationObserver(look);
    signal.addEventListener('abort', () => {
      watch.disconnect();
      no(signal.reason);
    });
    watch.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-scene-state'],
    });
    look();
  });
}

/**
 * Resolves as soon as the page on the canvas looks the way it will stay: the first frame of its 3D
 * is on the screen. Without 3D in view, or where the browser cannot draw it, the page alone counts.
 */
export async function firstPicture(root: HTMLElement, signal: AbortSignal): Promise<void> {
  const frame = await until(root, signal, () => root.querySelector<HTMLElement>('.vx-frame'));
  const inView = (el: Element) =>
    overlap(el.getBoundingClientRect(), frame.getBoundingClientRect());
  const scene = await until(root, signal, () => {
    const el = frame.querySelector<HTMLElement>('.site-scene');
    if (!el || !inView(el)) return 'none' as const;
    return /^(ready|fallback)$/.test(el.dataset.sceneState ?? '') ? el : null;
  });
  const pictures = [...frame.querySelectorAll('img')].filter((i) => i.currentSrc && inView(i));
  await Promise.all(
    // One that does not load leaves its space empty, and that is what stays
    [document.fonts.ready, ...pictures.map((i) => i.decode().catch(() => undefined))],
  );
  if (scene !== 'none' && scene.dataset.sceneState === 'ready') {
    // It fades in over its picture. Without one it fades in over a plain area
    const still = scene.querySelector<HTMLImageElement>('.site-scene__poster img');
    const canvas = scene.querySelector('.site-scene__canvas');
    if (!still?.naturalWidth)
      await Promise.all(
        canvas?.getAnimations().map((a) => a.finished.catch(() => undefined)) ?? [],
      );
  }
  await painted();
  signal.throwIfAborted();
}
