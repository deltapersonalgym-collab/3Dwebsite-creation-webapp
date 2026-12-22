import { frameFor } from '@/app/app/[orgSlug]/sites/[siteId]/studio/canvas/geometry';

/**
 * Stepping back from a page to the studio that stands around it. Kept apart from the DOM, so that the
 * arithmetic can be tested.
 */

export interface Size {
  width: number;
  height: number;
}
export interface Rect extends Size {
  x: number;
  y: number;
}

/** What lies around the page in a wide studio, with both panels open (studio.css). */
export const STUDIO = { bar: 48, rail: 48, left: 256, right: 280 };

/** Where the page will lie in a studio of this size, before there is one that could be asked. */
export function pageIn(studio: Size, screen: Size): Rect {
  const room = {
    w: studio.width - STUDIO.rail - STUDIO.left - STUDIO.right,
    h: studio.height - STUDIO.bar,
  };
  const { width, height, fit } = frameFor(room, 'desktop', { screen });
  return {
    x: STUDIO.rail + STUDIO.left + (room.w - width * fit) / 2,
    y: STUDIO.bar + (room.h - height * fit) / 2,
    width: width * fit,
    height: height * fit,
  };
}

/** A point p of the thing appears at p * scale + (x, y). */
export interface View {
  scale: number;
  x: number;
  y: number;
}

/**
 * How the studio is drawn when a share of the way back is done. At 0 its page fills the window, at 1
 * it stands at its own size. The scale changes by the same factor for the same distance, and one point
 * of the window never moves: the way a camera pulls back.
 *
 * `studio` is its place in the window, `page` the place of the page inside it.
 */
export function stepBack(studio: Rect, page: Rect, screen: Size, way: number): View {
  if (way >= 1) return { scale: 1, x: 0, y: 0 };
  const from = screen.width / page.width;
  const start = { x: -studio.x - page.x * from, y: -studio.y - page.y * from };
  if (way <= 0) return { scale: from, ...start };
  const scale = from ** (1 - way);
  const left = from === 1 ? 1 - way : (scale - 1) / (from - 1);
  return { scale, x: start.x * left, y: start.y * left };
}

/** The same view for something that lies over the page and is as large as the window. */
export function overPage(studio: Rect, page: Rect, screen: Size, view: View): View {
  return {
    scale: (page.width * view.scale) / screen.width,
    x: studio.x + view.x + page.x * view.scale,
    y: studio.y + view.y + page.y * view.scale,
  };
}

/** Starts and ends gently. */
export const eased = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
