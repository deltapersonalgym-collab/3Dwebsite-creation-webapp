import { createScene, createSection, type Scene, type Section } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { composeShifts } from './compose';
import {
  autoShift,
  ownShift,
  PHONE_ASPECT,
  STILL_KINDS,
  stillFrames,
  stillSource,
  stillSpots,
  type StillColors,
} from './stills';

const COLORS: StillColors = { primary: '#114433', surface: '#ffffff', text: '#111111' };
const turntable: Scene = {
  ...createScene('product_turntable', 'Lamp'),
  display: { desktop: 'backdrop', mobile: 'backdrop' },
  mobile: { distance: 5 },
  objects: [
    {
      id: 'obj_lamp000001',
      name: 'Lamp',
      source: { kind: 'catalog', key: 'sphere' },
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      motion: { kind: 'float', speed: 1, amount: 1 },
    },
  ],
};
const text = (style?: Section['style']): Section => ({ ...createSection('text'), style });
const source = (scene: Scene, over: Partial<Parameters<typeof stillFrames>[0]> = {}) =>
  STILL_KINDS.map((kind) =>
    stillSource({ scene, sections: [text()], ...over }, COLORS, {}, kind),
  ).join('\n');

describe('what a still depends on', () => {
  const before = source(turntable);

  it.each<[string, (s: Scene) => Scene]>([
    ['its ID', (s) => ({ ...s, id: 'scn_other00001' })],
    ['its description', (s) => ({ ...s, alt: 'Another text' })],
    [
      'the IDs and names of its objects',
      (s) => ({
        ...s,
        objects: s.objects!.map((o) => ({ ...o, id: 'obj_other00001', name: 'Other' })),
      }),
    ],
    [
      'movement',
      (s) => ({
        ...s,
        motion: { autoRotate: true, rotateSpeed: 9, scrollLinked: true },
        objects: s.objects!.map((o) => ({ ...o, motion: undefined })),
      }),
    ],
    [
      'where the page puts it',
      (s) => ({
        ...s,
        camera: { ...s.camera, shift: [12, -8] },
        mobile: { ...s.mobile, shift: [0, 20] } as Scene['mobile'],
      }),
    ],
    [
      'labels',
      (s) => ({ ...s, hotspots: [{ id: 'hot_a000000001', label: 'Here', position: [0, 1, 0] }] }),
    ],
    [
      'the order in which the database returns its fields',
      (s) => Object.fromEntries(Object.entries(s).reverse()) as Scene,
    ],
    [
      'objects that are hidden',
      (s) => ({
        ...s,
        objects: [...s.objects!, { ...s.objects![0]!, id: 'obj_hidden0001', hidden: true }],
      }),
    ],
  ])('not %s', (_what, change) => {
    expect(source(change(structuredClone(turntable)))).toBe(before);
  });

  it.each<[string, (s: Scene) => Scene]>([
    ['the camera', (s) => ({ ...s, camera: { ...s.camera, azimuth: 40 } })],
    ['the light', (s) => ({ ...s, lighting: { ...s.lighting, intensity: 1.4 } })],
    [
      'the size of an object',
      (s) => ({
        ...s,
        objects: s.objects!.map((o) => ({ ...o, scale: [2, 2, 2] as [number, number, number] })),
      }),
    ],
    ['the place on the page', (s) => ({ ...s, display: { desktop: 'split', mobile: 'banner' } })],
  ])('%s', (_what, change) => {
    expect(source(change(structuredClone(turntable)))).not.toBe(before);
  });

  it('its colours and the content of its files', () => {
    const page = { scene: turntable, sections: [text()] };
    const make = (colors: StillColors, files: Record<string, string>) =>
      stillSource(page, colors, files, 'wide');
    const plain = make(COLORS, {});
    expect(make({ ...COLORS, primary: '#aa0000' }, {})).not.toBe(plain);
    expect(make(COLORS, { model: 'a' })).not.toBe(make(COLORS, { model: 'b' }));
  });

  it('only the first step of a story', () => {
    const story = createScene('scroll_explainer', 'Lamp');
    const later = structuredClone(story);
    later.steps![1]!.camera.distance += 1;
    later.steps![1]!.caption = 'Other';
    expect(source(later)).toBe(source(story));
    later.steps![0]!.camera.distance += 1;
    expect(source(later)).not.toBe(source(story));
  });
});

describe('area of a still', () => {
  const frames = (display: Scene['display'], valign?: 'start' | 'center' | 'end') =>
    stillFrames({
      scene: { ...turntable, display },
      sections: [text(valign && { mobile: { valign } })],
    });

  it('has room around the subject for every place on the page', () => {
    for (const desktop of ['banner', 'split', 'backdrop', 'story'] as const)
      for (const mobile of ['banner', 'poster', 'backdrop'] as const) {
        const both = frames({ desktop, mobile });
        for (const kind of STILL_KINDS) {
          const { width, height, unit } = both[kind];
          expect(width * height, `${desktop} ${mobile} ${kind}`).toBeLessThan(6_000_000);
          expect(width / unit).toBeGreaterThanOrEqual(1.25);
          expect(height / unit).toBeGreaterThanOrEqual(1.3);
        }
      }
  });

  it.each([
    ['a low laptop', 1366, 625],
    ['a laptop', 1280, 720],
    ['a large screen', 1920, 940],
    ['a tablet', 1024, 768],
    ['an upright tablet', 820, 1180],
  ])('covers %s with text in the middle of its edge', (_what, w, h) => {
    // The smallest room and its margins, as in site.css, and what fov() in engine.ts makes of them
    for (const [valign, part, top, bottom] of [
      ['start', 0.42, 12, 24],
      ['end', 0.46, 76, 0],
    ] as const) {
      const { wide } = stillFrames({
        scene: turntable,
        sections: [text({ textAlign: 'center', valign })],
      });
      const room = part * h - top - bottom;
      const middle = valign === 'start' ? h - bottom - room / 2 : top + room / 2;
      // Pixels for the height that the camera's angle covers
      const unit = Math.min(w / 1.25, 1.4 * room);
      expect(wide.width / wide.unit).toBeGreaterThanOrEqual(w / unit);
      expect((wide.height / wide.unit) * wide.rise).toBeGreaterThanOrEqual(middle / unit);
      expect((wide.height / wide.unit) * (1 - wide.rise)).toBeGreaterThanOrEqual(
        (h - middle) / unit,
      );
    }
  });

  it.each([
    ['a low laptop', 1366 / 625],
    ['a large screen', 1920 / 940],
  ])('covers %s with the subject beside the text', (_what, aspect) => {
    const page = { scene: turntable, sections: [text()] };
    const { wide } = stillFrames(page);
    const [aside] = composeShifts(page.scene, page.sections).wide[0]!;
    expect(wide.width / wide.unit / 2).toBeGreaterThanOrEqual(((50 + aside) / 100) * aspect);
  });

  it('is larger towards the text of a phone', () => {
    const behind = { desktop: 'backdrop', mobile: 'backdrop' } as const;
    expect(frames(behind).phone).toMatchObject({ aspect: PHONE_ASPECT, rise: 1 / 3 });
    expect(frames(behind, 'start').phone.rise).toBeCloseTo(2 / 3);
    expect(frames(behind, 'center').phone.rise).toBe(0.5);
    expect(frames(behind).wide.rise).toBe(0.5);
    expect(frames({ desktop: 'backdrop', mobile: 'banner' }).phone.rise).toBe(0.5);
  });

  it('is placed by the point where the subject was drawn', () => {
    for (const valign of ['start', 'center', 'end'] as const) {
      const style = { textAlign: 'center', valign, mobile: { valign } } as const;
      const page = { scene: turntable, sections: [text(style)] };
      const spots = stillSpots(turntable, composeShifts(page.scene, page.sections));
      const drawn = stillFrames(page);
      for (const kind of STILL_KINDS) {
        const { rise, unit } = drawn[kind];
        expect(spots[kind]).toMatchObject({ rise, unit });
      }
    }
  });
});

describe('place of the subject', () => {
  it('counts the shift of the document from the automatic one', () => {
    const scene: Scene = { ...turntable, camera: { ...turntable.camera, shift: [-4, 6] } };
    const shifts = composeShifts(scene, [text()]);
    expect(shifts).toEqual(composeShifts(turntable, [text()]));
    const spot = stillSpots(scene, shifts).wide;
    expect(spot.auto).toEqual(shifts.wide[0]);
    expect(spot.own).toEqual([-4, 6]);
  });

  it('is set for phones apart from desktops', () => {
    const scene = {
      ...turntable,
      camera: { ...turntable.camera, shift: [10, 10] },
      mobile: { ...turntable.mobile, shift: [0, -5] },
    } as Scene;
    expect(ownShift(scene, false)).toEqual([10, 10]);
    expect(ownShift(scene, true)).toEqual([0, -5]);
    expect(ownShift({ ...scene, mobile: undefined }, true)).toEqual([0, 0]);
  });

  it('comes with the width of a whole page where the subject stands beside its text', () => {
    const across = (style?: Section['style']) => {
      const { wide, phone } = stillSpots(turntable, composeShifts(turntable, [text(style)]));
      return [wide.across, phone.across];
    };
    expect(across()).toEqual([1.6, 0.82]);
    // Above or below a text the subject may have the whole width
    expect(across({ align: 'center', textAlign: 'center' })).toEqual([0.82, 0.82]);
  });

  it('leaves a text above or below the subject its part of an upright screen', () => {
    const behind = {
      ...turntable,
      display: { ...turntable.display, mobile: 'backdrop' },
    } as Scene;
    const share = (scene: Scene, valign: 'start' | 'center' | 'end') => {
      const section = text({ mobile: { valign } });
      const { wide, phone } = stillSpots(scene, composeShifts(scene, [section]));
      return [wide.share, phone.share];
    };
    expect(share(behind, 'end')).toEqual([1, 0.68]);
    expect(share(behind, 'start')).toEqual([1, 0.68]);
    // In front of the subject, or on a page where it has a place of its own, the text takes none of it
    expect(share(behind, 'center')).toEqual([1, 1]);
    expect(share({ ...behind, display: { ...behind.display, mobile: 'banner' } }, 'end')).toEqual([
      1, 1,
    ]);
  });

  it('can differ from step to step of a story', () => {
    const story = createScene('scroll_explainer', 'Lamp');
    story.camera.shift = [5, 0];
    story.steps![1]!.camera.shift = [-9, 0];
    expect(ownShift(story, false, 0)).toEqual([5, 0]);
    expect(ownShift(story, false, 1)).toEqual([-9, 0]);
    const shifts = {
      wide: [
        [23, 0],
        [-23, 0],
      ] as [number, number][],
      narrow: [0, 17] as const,
      rooms: {},
    };
    const auto = (narrow: boolean, step: number) =>
      autoShift({ ...shifts, narrow: [...shifts.narrow] }, narrow, step);
    expect([auto(false, 0), auto(false, 1), auto(false, 7), auto(true, 1)]).toEqual([
      [23, 0],
      [-23, 0],
      [-23, 0],
      [0, 17],
    ]);
    expect(autoShift(undefined, false)).toEqual([0, 0]);
  });
});
