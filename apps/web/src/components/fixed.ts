/**
 * Where `position: fixed` counts from for an element, and how far it may reach, in the pixels of the
 * window. That is the window itself, except inside a part with `data-window`: its stylesheet makes
 * it the containing block, because the page around it may be moved and scaled.
 */
export function fixedArea(el: Element | null | undefined) {
  const right = document.documentElement.clientWidth;
  const bottom = window.innerHeight;
  const own = el?.closest('[data-window]')?.getBoundingClientRect();
  return own
    ? {
        x: own.left,
        y: own.top,
        left: Math.max(0, own.left),
        top: Math.max(0, own.top),
        right: Math.min(right, own.right),
        bottom: Math.min(bottom, own.bottom),
      }
    : { x: 0, y: 0, left: 0, top: 0, right, bottom };
}

/** A point of the window as `left` and `top` of a fixed element beside `el`. */
export function fixedAt(el: Element | null | undefined, p: { x: number; y: number }) {
  const { x, y } = fixedArea(el);
  return { x: p.x - x, y: p.y - y };
}
