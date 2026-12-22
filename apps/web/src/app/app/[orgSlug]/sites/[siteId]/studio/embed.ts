'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';

/** The studio as a part of another page, such as the landing page. */
export interface Embedding {
  /**
   * False while the page around only shows the studio. Nothing in it answers then, no marks lie over
   * the page, and its 3D moves as it will for visitors.
   */
  active: boolean;
  /** Window of the visitor. The canvas lays the site out as this window would. */
  screen?: ScreenSize;
}
export interface ScreenSize {
  width: number;
  height: number;
}

/**
 * Whether the keyboard and the wheel belong to the studio. On a page of its own they always do.
 * Inside another page a press takes them. A press elsewhere gives both back, and the pointer leaving
 * or Escape gives back the wheel, so that nobody is caught while scrolling past.
 */
export interface Attention {
  keys(): boolean;
  wheel(): boolean;
}
const UNDIVIDED: Attention = { keys: () => true, wheel: () => true };

export function useAttention(
  root: RefObject<HTMLElement | null>,
  embed: Embedding | null,
): Attention {
  const embedded = !!embed;
  const active = embed?.active ?? true;
  const pressed = useRef(false);
  const wheel = useRef(false);
  const live = useRef(active);
  useEffect(() => {
    live.current = active;
    const el = root.current;
    if (!embedded || !el) return;
    // The stylesheet lets the areas inside scroll only while the wheel is theirs
    const take = (on: boolean) => {
      wheel.current = on;
      el.toggleAttribute('data-wheel', on);
    };
    if (!active) {
      pressed.current = false;
      return take(false);
    }
    const press = (e: PointerEvent) => take((pressed.current = el.contains(e.target as Node)));
    // A finger leaves with every tap
    const leave = (e: PointerEvent) => e.pointerType !== 'touch' && take(false);
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && take(false);
    document.addEventListener('pointerdown', press, true);
    el.addEventListener('pointerleave', leave);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', press, true);
      el.removeEventListener('pointerleave', leave);
      window.removeEventListener('keydown', escape, true);
    };
  }, [root, embedded, active]);
  return useMemo(
    () =>
      !embedded
        ? UNDIVIDED
        : {
            keys: () => {
              const at = document.activeElement;
              const nowhere = !at || at === document.body;
              return live.current && (nowhere ? pressed.current : !!root.current?.contains(at));
            },
            wheel: () => wheel.current,
          },
    [root, embedded],
  );
}

/** From this width on, an embedded studio has room for its panels beside the page. */
const WIDE = 960;

/** Tells whether an embedded studio is narrow, before it is painted and whenever that changes. */
export function useOwnWidth(
  root: RefObject<HTMLElement | null>,
  embedded: boolean,
  change: (now: { narrow: boolean; width: number; first: boolean }) => void,
) {
  const tell = useRef(change);
  useLayoutEffect(() => {
    tell.current = change;
  });
  useLayoutEffect(() => {
    const el = root.current;
    if (!embedded || !el) return;
    let was: boolean | null = null;
    const read = () => {
      const width = el.clientWidth;
      const narrow = width < WIDE;
      // Without a width the page around has not made room for it yet
      if (!width || narrow === was) return;
      const first = was === null;
      was = narrow;
      tell.current({ narrow, width, first });
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [root, embedded]);
}

/**
 * Point of the window in the pixels that `position: fixed` counts in. An embedded studio is a window
 * of its own for what lies inside of it (studio.css), because the page around it may be scaled.
 */
export function fixedAt(root: Element | null, p: { x: number; y: number }) {
  if (!root?.hasAttribute('data-embedded')) return p;
  const r = root.getBoundingClientRect();
  return { x: p.x - r.left, y: p.y - r.top };
}
