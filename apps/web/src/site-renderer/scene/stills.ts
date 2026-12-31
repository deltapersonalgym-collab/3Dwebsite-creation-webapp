/**
 * Still pictures of the 3D: what a page shows until the 3D runs, and all it shows where the 3D
 * cannot run. They are drawn by the same engine, so the 3D takes over without a jump.
 *
 * A still has its subject in the middle and shows more around it than any screen does. The page puts
 * the subject where the text leaves room (see .site-scene__poster[data-still] in site.css), which is
 * what the engine's shift does to the live view. So one picture fits every width, and moving the text
 * needs no new one.
 */
import type { Page, Scene, Theme } from '@mirai/site-schema';
import { placement, roomSides, type RoomSide } from '../placement';
import type { Shift, Shifts } from './compose';

/** `wide` for desktops and tablets, `phone` for pages of 640px and less. */
export const STILL_KINDS = ['wide', 'phone'] as const;
export type StillKind = (typeof STILL_KINDS)[number];

export interface Still {
  url: string;
  width: number;
  height: number;
}
export type Stills = Partial<Record<StillKind, Still>>;

/** Raise it when the engine draws scenes differently: every still is then made again. */
const STILL_VERSION = 2;

export interface StillFrame {
  width: number;
  height: number;
  /** Pixels for the height that the camera's angle covers in a view. */
  unit: number;
  /** Where the subject is between the upper edge (0) and the lower one (1). */
  rise: number;
  /** Typical proportions of the area the still is for. */
  aspect: number;
}

/** Proportions of a phone with the 3D behind its text. */
export const PHONE_ASPECT = 0.46;

/**
 * Width that a view always shows, in heights that the camera's angle covers. Beside a text it is the width of
 * the screen that pages are composed for. On a narrower one the subject becomes smaller with the page, instead
 * of running under the text and out of the picture.
 */
const ACROSS = 0.82;
const ACROSS_BESIDE = 1.6;
export const acrossOf = (shifts: Shifts | undefined, narrow: boolean) =>
  !narrow && shifts?.wide.some(([x]) => x !== 0) ? ACROSS_BESIDE : ACROSS;

/**
 * Part of the height that this measure takes on an upright screen whose text stands above or below the
 * subject. A phone is too narrow for more; on a tablet the subject would reach under the text and the header.
 */
const SHARE = 0.68;
export const shareOf = (shifts: Shifts | undefined, narrow: boolean) =>
  narrow && shifts?.narrow[1] ? SHARE : 1;

/** Width of a still for phones behind a text, in the same measure. */
export const PHONE_WIDTH = 1.25;
/** Most that a wide view behind a text shows from top to bottom. */
export const TALLEST = 1.6;

/**
 * Where the subject has a room of its own, the view shows more of the scene on the side of the text. On a
 * wide screen the subject is then also smaller, and more fits around it.
 */
function scaleOf(kind: StillKind, room: RoomSide | undefined) {
  if (!room) return { unit: 900, rise: 0.5 };
  if (kind === 'wide') return { unit: 640, rise: room === 'above' ? 0.3 : 0.7 };
  return { unit: 900, rise: room === 'above' ? 1 / 3 : 2 / 3 };
}

/** `led`: see placement(). */
export type Drawn = Pick<Page, 'sections'> & { scene: Scene; led?: boolean };
export type StillColors = Pick<Theme['colors'], 'primary' | 'surface' | 'text'>;

/** What the two pictures cover. The areas they fill are listed in site.css. */
export function stillFrames({ scene, sections, led }: Drawn): Record<StillKind, StillFrame> {
  const place = placement(scene, sections, led);
  const behind = place === 'backdrop' || place === 'story';
  const half = place === 'split' || (place === 'after' && scene.preset === 'scroll_explainer');
  const rooms = roomSides(scene, sections, led);
  /** Width and height in views */
  const frame = (kind: StillKind, across: number, down: number, aspect: number): StillFrame => {
    const { unit, rise } = scaleOf(kind, rooms[kind]);
    const [width, height] = [Math.round(across * unit), Math.round(down * unit)];
    return { width, height, unit, rise, aspect };
  };
  return {
    wide: rooms.wide
      ? frame('wide', 4.7, 2.2, 1.6)
      : behind
        ? frame('wide', 3.6, TALLEST, 1.6)
        : half
          ? frame('wide', 1.4, 1.3, 1)
          : frame('wide', 2.4, 1.3, 1.8),
    phone:
      behind && scene.display.mobile === 'backdrop'
        ? frame('phone', PHONE_WIDTH, 3, PHONE_ASPECT)
        : frame('phone', 1.6, 1.3, 1.2),
  };
}

/** The scene as it stands when the page opens, without what never changes the picture. */
export function stillScene(scene: Scene): Scene {
  const { camera, lighting, mobile, steps, model, objects } = scene;
  const first = steps?.[0];
  return {
    ...scene,
    alt: '',
    fallbackImage: undefined,
    hotspots: undefined,
    display: { desktop: 'banner', mobile: 'banner' },
    motion: { autoRotate: false, rotateSpeed: 0, scrollLinked: false },
    camera: { ...camera, shift: undefined },
    lighting: { ...lighting, follow: undefined },
    ...(mobile ? { mobile: { ...mobile, shift: undefined, disableMotion: undefined } } : {}),
    ...(model ? { model: { ...model, animation: undefined } } : {}),
    ...(objects
      ? {
          objects: objects
            .filter((o) => !o.hidden)
            .map((o) => ({
              ...o,
              name: undefined,
              motion: undefined,
              source: o.source.kind === 'model' ? { ...o.source, animation: undefined } : o.source,
            })),
        }
      : {}),
    ...(first
      ? {
          steps: [
            {
              ...first,
              id: 'step_still00001',
              sectionId: undefined,
              caption: '',
              camera: { ...first.camera, shift: undefined },
            },
          ],
        }
      : {}),
  };
}

/** Keys in order, so that a document reads the same before and after the database. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => [k, canonical(x)]),
  );
}

/**
 * Everything a still depends on. Two equal texts mean the same picture. `files` holds a fingerprint for
 * each file of the scene: a replaced file keeps its place in the document.
 */
export function stillSource(
  page: Drawn,
  colors: StillColors,
  files: Record<string, string>,
  kind: StillKind,
): string {
  const scene = stillScene(page.scene);
  const { primary, surface, text } = colors;
  const source = JSON.stringify(
    canonical({
      v: STILL_VERSION,
      kind,
      frame: stillFrames(page)[kind],
      colors: { primary, surface, text },
      files,
      scene,
    }),
  );
  // A copied page has other IDs and looks the same
  return [scene.id, ...(scene.objects ?? []).map((o) => o.id)].reduce(
    (all, id, i) => all.replaceAll(`"${id}"`, `"#${i}"`),
    source,
  );
}

/** What the document adds to the automatic composition. */
export function ownShift(scene: Scene, narrow: boolean, step = 0): Shift {
  const story = scene.preset === 'scroll_explainer' ? scene.steps?.[step]?.camera.shift : undefined;
  const own = narrow ? scene.mobile?.shift : (story ?? scene.camera.shift);
  return [own?.[0] ?? 0, own?.[1] ?? 0];
}

/** The automatic composition: where the text leaves the subject room. */
export function autoShift(shifts: Shifts | undefined, narrow: boolean, step = 0): Shift {
  if (!shifts) return [0, 0];
  return narrow ? shifts.narrow : (shifts.wide[Math.min(step, shifts.wide.length - 1)] ?? [0, 0]);
}

export interface StillSpot extends Pick<StillFrame, 'unit' | 'rise'> {
  auto: Shift;
  own: Shift;
  /** See `acrossOf`. */
  across: number;
  /** See `shareOf`. */
  share: number;
}

/** Where the page puts the two pictures. The engine places the live view by the same numbers. */
export function stillSpots(scene: Scene, shifts: Shifts | undefined): Record<StillKind, StillSpot> {
  const spot = (kind: StillKind): StillSpot => ({
    ...scaleOf(kind, shifts?.rooms[kind]),
    auto: autoShift(shifts, kind === 'phone'),
    own: ownShift(scene, kind === 'phone'),
    across: acrossOf(shifts, kind === 'phone'),
    share: shareOf(shifts, kind === 'phone'),
  });
  return { wide: spot('wide'), phone: spot('phone') };
}
