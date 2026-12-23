import type { EditOp, OverlayBox, Page } from '@mirai/site-schema';
import { mobileOrder, type Device } from '../model';

/**
 * The arithmetic of the canvas, kept apart from the DOM. Lengths are in the pixels of the site, not
 * of the screen, unless a name says otherwise.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Width a site is laid out at, whatever room the canvas has. */
export const DESIGN_WIDTH: Record<Device, number> = { desktop: 1280, mobile: 390 };
const PHONE_HEIGHT = 844;
/** Taller computer screens than this are rare. A hero that fills one would look empty. */
const TALLEST_SCREEN = 1000;

export interface Frame {
  width: number;
  height: number;
  /** Height of the visitor's screen: 100 of the units a full-height section is measured in. */
  screen: number;
  /** Scale at which the frame fits into the room. */
  fit: number;
}

/**
 * The window the site is shown in. It is worked out for the fitted size only: zooming enlarges the
 * picture and never changes the layout.
 *
 * `whole` is for pages that are read one screen at a time. Their screen has to be the whole window,
 * or the next one would look in from below.
 *
 * With `screen` a computer page is laid out for that very window, and at least all of it is in view.
 */
export function frameFor(
  room: { w: number; h: number },
  device: Device,
  {
    whole = false,
    margin = 24,
    screen,
  }: { whole?: boolean; margin?: number; screen?: { width: number; height: number } } = {},
): Frame {
  const width = DESIGN_WIDTH[device];
  const w = Math.max(80, room.w - margin * 2);
  const h = Math.max(80, room.h - margin * 2);
  if (device === 'mobile') {
    const fit = Math.max(0.4, Math.min(1, w / width, h / PHONE_HEIGHT));
    return { width, height: PHONE_HEIGHT, screen: PHONE_HEIGHT, fit };
  }
  if (screen) {
    // Browsers start to paint something scaled on a whole pixel. The page around lays the same site
    // exactly under this one, so the frame has to stand on one, in the middle of the room
    const most = Math.max(
      2,
      Math.floor(Math.min(screen.width, w, (h * screen.width) / screen.height)),
    );
    const fit = (most - ((room.w - most) % 2)) / screen.width;
    return {
      width: screen.width,
      height: Math.max(screen.height, h / fit),
      screen: screen.height,
      fit,
    };
  }
  const fit = Math.min(1, w / width);
  const height = Math.max(480, Math.round(h / fit));
  return { width, height, screen: whole ? height : Math.min(height, TALLEST_SCREEN), fit };
}

const STOPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4];
export const clampZoom = (z: number) => Math.min(4, Math.max(0.1, z));
/** The next round zoom above or below the one in use. */
export function zoomStop(now: number, dir: 1 | -1): number {
  const next =
    dir > 0 ? STOPS.find((s) => s > now * 1.01) : [...STOPS].reverse().find((s) => s < now * 0.99);
  return next ?? clampZoom(now);
}

/* ---- sections ---- */

/** A section as it stands on the canvas, from top to bottom. */
export interface Row {
  id: string;
  top: number;
  bottom: number;
}
export interface Gap {
  /** How many of the rows are above it. */
  at: number;
  /** Where to draw it. */
  y: number;
}

const gapY = (rows: Row[], at: number) => (at < rows.length ? rows[at]!.top : rows.at(-1)!.bottom);

/** Where something let go at a height would land: before the first row whose middle is below it. */
export function landing(rows: Row[], y: number): Gap {
  if (!rows.length) return { at: 0, y: 0 };
  const i = rows.findIndex((r) => y < (r.top + r.bottom) / 2);
  const at = i < 0 ? rows.length : i;
  return { at, y: gapY(rows, at) };
}

/** The edge between two sections that is closest to a height, if one is within reach. */
export function edgeNear(rows: Row[], y: number, reach: number): Gap | null {
  let best: Gap | null = null;
  for (let at = 0; at <= rows.length && rows.length; at++) {
    // With the 3D between two sections there are two lines to aim at, both for the same place
    const lines = [gapY(rows, at), ...(at > 0 && at < rows.length ? [rows[at - 1]!.bottom] : [])];
    for (const line of lines)
      if (Math.abs(line - y) <= reach && (!best || Math.abs(line - y) < Math.abs(best.y - y)))
        best = { at, y: line };
  }
  return best;
}

/** Place in the document for a gap on the canvas. The two differ when a phone has its own order. */
export function indexAt(page: Page, rows: Row[], at: number): number {
  const next = rows[at];
  if (next) return page.sections.findIndex((s) => s.id === next.id);
  const last = rows.at(-1);
  return last ? page.sections.findIndex((s) => s.id === last.id) + 1 : page.sections.length;
}

/**
 * Puts a section into a gap between the others. On a phone the order is written for phones only and
 * the order on computers stays as it is.
 *
 * `rows` are the visible sections without the one that moves.
 */
export function moveOps(
  page: Page,
  rows: Row[],
  sectionId: string,
  at: number,
  device: Device,
): EditOp[] {
  const { sections } = page;
  if (device === 'desktop') {
    const others = sections.filter((s) => s.id !== sectionId);
    const next = rows[at];
    const toIndex = next ? others.findIndex((s) => s.id === next.id) : others.length;
    return toIndex === sections.findIndex((s) => s.id === sectionId)
      ? []
      : [{ op: 'move_section', pageId: page.id, sectionId, toIndex }];
  }
  const shown = mobileOrder(sections).filter((s) => !s.layout?.mobile?.hidden);
  const moving = shown.find((s) => s.id === sectionId);
  if (!moving) return [];
  const others = shown.filter((s) => s !== moving);
  const next = [...others.slice(0, at), moving, ...others.slice(at)];
  if (next.every((s, i) => s === shown[i])) return [];
  return next.flatMap((s, i): EditOp[] => {
    const order = i - next.length;
    return s.layout?.mobile?.order === order
      ? []
      : [
          {
            op: 'set_section_layout',
            pageId: page.id,
            sectionId: s.id,
            device: 'mobile',
            layout: { ...s.layout?.mobile, order },
          },
        ];
  });
}

/* ---- texts placed on the hero ---- */

/** Lines the moved thing has caught on, in percent of the area. */
export interface Guides {
  x: number | null;
  y: number | null;
}
const CATCH = 1.5;

/**
 * Keeps a text inside its area and lets it catch on the edges, the middle and the other texts.
 * Everything is in percent of the area; `height` is how tall the text came out.
 */
export function fitOverlay(
  box: OverlayBox,
  {
    mode,
    height,
    others = [],
    snap = true,
  }: { mode: 'move' | 'resize'; height: number; others?: OverlayBox[]; snap?: boolean },
): { box: OverlayBox; guides: Guides } {
  let { x, y, w } = box;
  const guides: Guides = { x: null, y: null };
  const near = (v: number, lines: [at: number, line: number][]) => {
    let best: [number, number] | null = null;
    if (snap)
      for (const c of lines)
        if (Math.abs(v - c[0]) <= CATCH && (!best || Math.abs(v - c[0]) < Math.abs(v - best[0])))
          best = c;
    return best;
  };
  if (mode === 'move') {
    const h = near(x, [
      [0, 0],
      [50 - w / 2, 50],
      [100 - w, 100],
      ...others.flatMap((o): [number, number][] => [
        [o.x, o.x],
        [o.x + o.w - w, o.x + o.w],
        [o.x + o.w / 2 - w / 2, o.x + o.w / 2],
      ]),
    ]);
    if (h) [x, guides.x] = h;
    const v = near(y, [
      [0, 0],
      [50 - height / 2, 50],
      [100 - height, 100],
      ...others.map((o): [number, number] => [o.y, o.y]),
    ]);
    if (v) [y, guides.y] = v;
    w = Math.min(Math.max(5, w), 100);
    x = Math.min(Math.max(0, x), 100 - w);
  } else {
    const right = near(x + w, [
      [100, 100],
      [50, 50],
      ...others.flatMap((o): [number, number][] => [
        [o.x, o.x],
        [o.x + o.w, o.x + o.w],
      ]),
    ]);
    if (right) {
      w = right[0] - x;
      guides.x = right[1];
    }
    // The left edge stays; the right one stops at the end of the area
    w = Math.min(Math.max(5, w), 100 - x);
  }
  y = Math.min(Math.max(0, y), Math.max(0, 100 - height));
  if (snap) {
    // Stopped by the edge of the area counts as caught
    if (guides.x === null) guides.x = x <= 0 && mode === 'move' ? 0 : x + w >= 99.95 ? 100 : null;
    if (guides.y === null && mode === 'move')
      guides.y = y <= 0 ? 0 : y + height >= 99.95 ? 100 : null;
  }
  const r = (n: number) => Math.round(n * 10) / 10 + 0;
  return { box: { x: r(x), y: r(y), w: r(w) }, guides };
}

/* ---- space inside a section ---- */

/** Padding after a drag, in steps of four like the rest of the spacing. */
export const dragPadding = (start: number, by: number, fine = false): number => {
  const step = fine ? 1 : 4;
  return Math.min(400, Math.max(0, Math.round((start + by) / step) * step));
};
