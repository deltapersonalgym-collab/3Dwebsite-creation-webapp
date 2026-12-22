import {
  applyOps,
  createSection,
  createStarterDocument,
  type EditOp,
  type Page,
  type SiteDocument,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { mobileOrder } from '../model';
import {
  clampZoom,
  dragPadding,
  edgeNear,
  fitOverlay,
  frameFor,
  indexAt,
  landing,
  moveOps,
  zoomStop,
  type Row,
} from './geometry';

const start = (): SiteDocument => {
  const doc = createStarterDocument({ name: 'Test' });
  const page = doc.pages[0]!;
  page.scene = undefined;
  page.sections = (['hero', 'text', 'features', 'cta'] as const).map((t) => createSection(t));
  return doc;
};
const rowsOf = (sections: { id: string }[], height = 100): Row[] =>
  sections.map((s, i) => ({ id: s.id, top: i * height, bottom: (i + 1) * height }));
const after = (doc: SiteDocument, ops: EditOp[]): Page =>
  (ops.length ? applyOps(doc, ops).document : doc).pages[0]!;

describe('the window of the canvas', () => {
  it('shows a computer page at its real width and scales it down to the room', () => {
    const f = frameFor({ w: 944, h: 798 }, 'desktop');
    expect(f.width).toBe(1280);
    expect(f.fit).toBeCloseTo(0.7, 3);
    // As tall as the room at that scale
    expect(f.height * f.fit).toBeCloseTo(750, 0);
  });
  it('never enlarges a page to fill a large screen', () => {
    expect(frameFor({ w: 2400, h: 1300 }, 'desktop').fit).toBe(1);
    expect(frameFor({ w: 2400, h: 1300 }, 'mobile').fit).toBe(1);
  });
  it('keeps a full-height section at the height of a real screen, unless the page is a story', () => {
    const room = { w: 700, h: 1000 };
    expect(frameFor(room, 'desktop').height).toBeGreaterThan(1000);
    expect(frameFor(room, 'desktop').screen).toBe(1000);
    const story = frameFor(room, 'desktop', { whole: true });
    expect(story.screen).toBe(story.height);
  });
  it('stays finite in a window that is almost gone', () => {
    // A window being dragged small, or a screen with a height of a few pixels, must not divide by zero
    for (const screen of [
      { width: 4000, height: 1 },
      { width: 1, height: 4000 },
      { width: 1512, height: 861 },
    ])
      for (const room of [
        { w: 0, h: 0 },
        { w: 1200, h: 1 },
      ]) {
        const f = frameFor(room, 'desktop', { screen });
        expect(f.fit).toBeGreaterThan(0);
        expect(Number.isFinite(f.height)).toBe(true);
      }
  });
  it('lays a page out for the window it is given, and shows at least all of it', () => {
    const screen = { width: 1512, height: 861 };
    const wide = frameFor({ w: 1000, h: 800 }, 'desktop', { screen });
    expect(wide).toMatchObject({ width: 1512, screen: 861 });
    expect(wide.width * wide.fit).toBeCloseTo(952, 5);
    expect(wide.height * wide.fit).toBeCloseTo(752, 0);
    // Too low for it: the height decides, and nothing of the first screen is cut off
    const low = frameFor({ w: 1400, h: 500 }, 'desktop', { screen });
    expect(low.height).toBeGreaterThanOrEqual(861);
    expect(low.height).toBeLessThan(866);
    expect(low.height * low.fit).toBeCloseTo(452, 5);
    // A tall window is not cut to the height of a usual one
    const tall = frameFor({ w: 1000, h: 1300 }, 'desktop', {
      screen: { width: 1200, height: 1400 },
    });
    expect(tall).toMatchObject({ width: 1200, screen: 1400 });
    expect(frameFor({ w: 900, h: 600 }, 'mobile', { screen })).toEqual(
      frameFor({ w: 900, h: 600 }, 'mobile'),
    );
  });
  it('stands on whole pixels then, so that it is painted where it is laid out', () => {
    for (const w of [856, 857, 1101, 1400])
      for (const h of [500, 851, 852])
        for (const screen of [
          { width: 1440, height: 900 },
          { width: 1511, height: 861 },
          { width: 1279, height: 720 },
        ]) {
          const f = frameFor({ w, h }, 'desktop', { screen });
          const [left, top] = [(w - f.width * f.fit) / 2, (h - f.height * f.fit) / 2];
          expect(left).toBeCloseTo(Math.round(left), 6);
          expect(top).toBeCloseTo(Math.round(top), 6);
        }
  });
  it('fits a phone in both directions', () => {
    const f = frameFor({ w: 900, h: 600 }, 'mobile');
    expect(f).toMatchObject({ width: 390, height: 844, screen: 844 });
    expect(f.height * f.fit).toBeCloseTo(552, 0);
    expect(frameFor({ w: 375, h: 900 }, 'mobile', { margin: 12 }).fit).toBeCloseTo(0.9, 2);
  });
  it('steps through round zoom factors and stops at the ends', () => {
    expect(zoomStop(0.71, 1)).toBe(0.75);
    expect(zoomStop(0.71, -1)).toBe(0.67);
    expect(zoomStop(1, 1)).toBe(1.25);
    expect(zoomStop(4, 1)).toBe(4);
    expect(zoomStop(0.1, -1)).toBe(0.1);
    expect(clampZoom(9)).toBe(4);
  });
});

describe('where a section lands', () => {
  const page = start().pages[0]!;
  const rows = rowsOf(page.sections);
  it('goes before the first section whose middle is below the pointer', () => {
    expect(landing(rows, -20)).toEqual({ at: 0, y: 0 });
    expect(landing(rows, 149)).toEqual({ at: 1, y: 100 });
    expect(landing(rows, 151)).toEqual({ at: 2, y: 200 });
    expect(landing(rows, 900)).toEqual({ at: 4, y: 400 });
    expect(landing([], 40)).toEqual({ at: 0, y: 0 });
  });
  it('offers an edge only within reach', () => {
    expect(edgeNear(rows, 112, 24)).toEqual({ at: 1, y: 100 });
    expect(edgeNear(rows, 150, 24)).toBeNull();
    expect(edgeNear(rows, 395, 24)).toEqual({ at: 4, y: 400 });
    expect(edgeNear([], 0, 24)).toBeNull();
  });
  it('knows both edges of a gap that holds the 3D', () => {
    const [a, b] = [
      { id: 'a', top: 0, bottom: 100 },
      { id: 'b', top: 600, bottom: 700 },
    ];
    expect(edgeNear([a, b], 105, 24)).toEqual({ at: 1, y: 100 });
    expect(edgeNear([a, b], 590, 24)).toEqual({ at: 1, y: 600 });
  });
  it('translates a gap into a place in the document', () => {
    expect(indexAt(page, rows, 0)).toBe(0);
    expect(indexAt(page, rows, 4)).toBe(4);
    // A phone that shows the last section first
    const phone = [rows[3]!, rows[0]!, rows[1]!, rows[2]!];
    expect(indexAt(page, phone, 1)).toBe(0);
    expect(indexAt(page, phone, 0)).toBe(3);
    expect(indexAt(page, phone, 4)).toBe(3);
  });
});

describe('moving a section', () => {
  it('reaches every place on a computer, and says nothing when it stays', () => {
    const doc = start();
    const { sections } = doc.pages[0]!;
    for (const moving of sections)
      for (let at = 0; at < sections.length; at++) {
        const others = sections.filter((s) => s !== moving);
        const ops = moveOps(doc.pages[0]!, rowsOf(others), moving.id, at, 'desktop');
        const want = [...others.slice(0, at), moving, ...others.slice(at)].map((s) => s.id);
        if (want.join() === sections.map((s) => s.id).join()) expect(ops).toEqual([]);
        else {
          expect(ops).toHaveLength(1);
          expect(after(doc, ops).sections.map((s) => s.id)).toEqual(want);
        }
      }
  });
  it('reaches every place on a phone and leaves the computer alone', () => {
    const doc = start();
    const { sections } = doc.pages[0]!;
    for (const moving of sections)
      for (let at = 0; at < sections.length; at++) {
        const others = sections.filter((s) => s !== moving);
        const ops = moveOps(doc.pages[0]!, rowsOf(others), moving.id, at, 'mobile');
        const page = after(doc, ops);
        const want = [...others.slice(0, at), moving, ...others.slice(at)].map((s) => s.id);
        expect(mobileOrder(page.sections).map((s) => s.id)).toEqual(want);
        expect(page.sections.map((s) => s.id)).toEqual(sections.map((s) => s.id));
      }
  });
  it('keeps what else a phone does differently', () => {
    const doc = start();
    const page = doc.pages[0]!;
    page.sections[1]!.layout = { mobile: { hidden: true } };
    const shown = page.sections.filter((_, i) => i !== 1);
    const ops = moveOps(page, rowsOf(shown.slice(0, 2)), shown[2]!.id, 0, 'mobile');
    const next = after(doc, ops);
    expect(next.sections[1]!.layout).toEqual({ mobile: { hidden: true } });
    expect(
      mobileOrder(next.sections)
        .filter((s) => !s.layout?.mobile?.hidden)
        .map((s) => s.id),
    ).toEqual([shown[2]!.id, shown[0]!.id, shown[1]!.id]);
  });
});

describe('texts on the hero', () => {
  const at = (x: number, y: number, w = 20) => ({ x, y, w });
  it('catches the edges and the middle of the area', () => {
    expect(fitOverlay(at(1.2, 30), { mode: 'move', height: 10 })).toEqual({
      box: at(0, 30),
      guides: { x: 0, y: null },
    });
    expect(fitOverlay(at(39.4, 46), { mode: 'move', height: 10 })).toEqual({
      box: at(40, 45),
      guides: { x: 50, y: 50 },
    });
    expect(fitOverlay(at(79, 91), { mode: 'move', height: 10 }).box).toEqual(at(80, 90));
  });
  it('catches the other texts', () => {
    const others = [at(12, 63, 30)];
    const r = fitOverlay(at(13, 62.2), { mode: 'move', height: 5, others });
    expect(r).toEqual({ box: at(12, 63), guides: { x: 12, y: 63 } });
    expect(fitOverlay({ x: 5, y: 10, w: 36 }, { mode: 'resize', height: 5, others }).box.w).toBe(
      37,
    );
  });
  it('stays inside the area', () => {
    for (const mode of ['move', 'resize'] as const)
      for (const x of [-40, 0, 33, 88])
        for (const y of [-10, 50, 140])
          for (const w of [-3, 5, 60, 180]) {
            const start = mode === 'resize' ? Math.max(0, Math.min(95, x)) : x;
            const { box } = fitOverlay({ x: start, y, w }, { mode, height: 12 });
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.w).toBeGreaterThanOrEqual(5);
            expect(box.x + box.w).toBeLessThanOrEqual(100.001);
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(box.y + 12).toBeLessThanOrEqual(100.001);
            if (mode === 'resize') expect(box.x).toBe(start);
          }
  });
  it('moves by single steps when it must not catch', () => {
    const r = fitOverlay(at(1, 30), { mode: 'move', height: 10, snap: false });
    expect(r).toEqual({ box: at(1, 30), guides: { x: null, y: null } });
  });
});

it('drags the space inside a section in steps of four', () => {
  expect(dragPadding(88, 5)).toBe(92);
  expect(dragPadding(88, 5, true)).toBe(93);
  expect(dragPadding(20, -50)).toBe(0);
  expect(dragPadding(390, 50)).toBe(400);
});
