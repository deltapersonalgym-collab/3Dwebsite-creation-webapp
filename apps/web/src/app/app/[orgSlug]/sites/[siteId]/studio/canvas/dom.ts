import { BUTTON_PATH, type Selection } from '../model';
import type { Box, Row } from './geometry';

/** Reads the drawn page. The marks it looks for are set by the site renderer while editing. */

const SECTION = 'section[data-vx-section]';

/** The place of an element on the page, in the pixels of the site. */
export function boxOf(el: Element, root: HTMLElement, scale: number): Box {
  const r = el.getBoundingClientRect();
  const o = root.getBoundingClientRect();
  return {
    x: (r.left - o.left) / scale,
    y: (r.top - o.top) / scale,
    w: r.width / scale,
    h: r.height / scale,
  };
}

/**
 * How large a pixel of the site is on screen. That is the scale of the canvas, unless the page
 * around an embedded studio is scaled as well.
 */
export function drawnAt(root: HTMLElement, scale: number): number {
  const seen = root.getBoundingClientRect().width / root.offsetWidth;
  // Close to it means rounding. Without a size there is nothing to see
  return !Number.isFinite(seen) || Math.abs(seen / scale - 1) < 0.001 ? scale : seen;
}

export const sectionEl = (root: HTMLElement | null, id: string) =>
  root?.querySelector<HTMLElement>(`section[id="${CSS.escape(id)}"]`) ?? null;

/** What has to be measured again as soon as its size changes: the page, its sections, the selected part. */
export const watched = (root: HTMLElement, selection: Selection): Set<Element> =>
  new Set([
    root,
    ...root.querySelectorAll(SECTION),
    ...[elementOf(root, selection)].filter((el) => el !== null),
  ]);

/** The visible sections from top to bottom. A phone may leave some out and has its own order. */
export function rowsOf(root: HTMLElement, scale: number): Row[] {
  return [...root.querySelectorAll<HTMLElement>(SECTION)]
    .filter((el) => el.offsetParent !== null)
    .map((el) => {
      const { y, h } = boxOf(el, root, scale);
      return { id: el.id, top: y, bottom: y + h };
    })
    .sort((a, b) => a.top - b.top);
}

/** The element a selection stands for. */
export function elementOf(root: HTMLElement | null, selection: Selection): HTMLElement | null {
  if (!root || !selection) return null;
  switch (selection.kind) {
    case 'page':
      return null;
    case 'scene':
    case 'object':
      return root.querySelector<HTMLElement>('.site-scene');
    case 'section':
      return shown(sectionEl(root, selection.sectionId));
    case 'element': {
      const path = CSS.escape(selection.path);
      const section = sectionEl(root, selection.sectionId);
      return shown(
        section?.querySelector<HTMLElement>(`[data-vx-cta="${path}"]`) ??
          section?.querySelector<HTMLElement>(`[data-vx-path="${path}"]`) ??
          null,
      );
    }
  }
}
const shown = (el: HTMLElement | null) => (el?.offsetParent ? el : null);

/** What a click on an element selects: the innermost thing that can be changed. */
export function selectionAt(target: Element): Selection {
  const section = target.closest<HTMLElement>(SECTION);
  if (!section) return target.closest('.site-scene') ? { kind: 'scene' } : { kind: 'page' };
  const path =
    target.closest<HTMLElement>('[data-vx-cta]')?.dataset.vxCta ??
    target.closest<HTMLElement>('[data-vx-path]')?.dataset.vxPath;
  return path
    ? { kind: 'element', sectionId: section.id, path }
    : { kind: 'section', sectionId: section.id };
}

/** A box on the page. While the reader scrolls past it, `pinned` stays in view inside of it. */
export interface Mark {
  box: Box;
  pinned?: { top: number; h: number };
}

/** The 3D of a story stays in place while the text scrolls over it. Its frame has to do the same. */
export function sceneMark(scene: HTMLElement, root: HTMLElement, scale: number): Mark {
  const held = [scene, scene.querySelector<HTMLElement>('.site-scene__viewport')].find(
    (el) => el && getComputedStyle(el).position === 'sticky',
  );
  if (!held) return { box: boxOf(scene, root, scale) };
  let area = held.parentElement!;
  while (getComputedStyle(area).display === 'contents') area = area.parentElement!;
  const [own, all] = [boxOf(held, root, scale), boxOf(area, root, scale)];
  return {
    box: { x: own.x, y: all.y, w: own.w, h: all.h },
    pinned: { top: parseFloat(getComputedStyle(held).top) || 0, h: held.offsetHeight },
  };
}

/** Words of a button are edited, not the button. */
export const textPathOf = (path: string) => (BUTTON_PATH.test(path) ? `${path}.label` : path);

/** A dialog on top has the keyboard to itself: no key may reach the page behind it. */
export const dialogOpen = () => !!document.querySelector('dialog[open]');
