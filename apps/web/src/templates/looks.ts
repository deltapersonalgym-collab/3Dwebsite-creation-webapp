/**
 * The looks the AI can choose from for a new site. Each is the set, the colors and the layout of a template,
 * made again for another subject and another color, so that no two businesses get the same page.
 *
 * Everything here is decided by rules: the AI names a look, a color and up to three things (subjects.ts).
 */
import {
  newId,
  type Scene,
  type SceneObject,
  type SectionStyle,
  type Theme,
} from '@mirai/site-schema';
import { contrast, luminance, mixHex } from '@/site-renderer/tone';
import type { Say, SceneDraft } from './scenes';
import {
  colorOf,
  partsOf,
  round,
  scaleFor,
  standing,
  type Chosen,
  type SubjectKey,
} from './subjects';
import type { TemplateKey } from './index';

type Triple = [number, number, number];
type Colors = Theme['colors'];
const INK = '#141414';

/* ---- colors -------------------------------------------------------------------------------- */

/** Mixes towards `to` until the color can be read on `on`. */
function until(color: string, to: string, on: string, ratio: number): string {
  let out = color;
  for (let t = 0.06; t <= 1 && contrast(out, on) < ratio; t += 0.06) out = mixHex(color, to, t);
  return out;
}
/** Dark enough for text on a light page, and for a button with white text. */
const deep = (color: string) => until(color, '#0c0c0e', '#ffffff', 7);
/** Light enough to be seen on black. */
const bright = (color: string) => until(color, '#ffffff', '#0a0a0b', 6);
/** Light enough to carry black text, and still a color. */
const loud = (color: string) => until(color, '#ffffff', INK, 7.5);
/** Whether two colors are hard to tell apart. */
export function near(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const part = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [part(a), part(b)];
  return Math.hypot(...x.map((v, i) => v - y[i]!)) < 90;
}
const tint = (base: string, color: string, t: number) => mixHex(base, color, t);

/** White with a breath of the color, for pages that are mostly empty. */
const paper = (color: string) => tint('#ffffff', color, 0.06);

const LIGHT: Colors = {
  primary: '#111111',
  secondary: '#4a4a4a',
  background: '#ffffff',
  surface: '#f4f4f2',
  text: INK,
  mutedText: '#5c5c5c',
};
const night = (color: string): Colors => ({
  primary: '#ffffff',
  secondary: bright(color),
  background: tint('#09090a', color, 0.03),
  surface: tint('#161618', color, 0.06),
  text: '#f5f5f5',
  mutedText: '#a8a8ab',
});

/* ---- the set ------------------------------------------------------------------------------- */

const MAX = 12;
const still = { autoRotate: false, rotateSpeed: 0, scrollLinked: false };
const turning = (rotateSpeed: number) => ({ autoRotate: true, rotateSpeed, scrollLinked: false });
const behind = { desktop: 'backdrop', mobile: 'backdrop' } as const;

function piece(
  key:
    | 'sphere'
    | 'ring'
    | 'plus'
    | 'knot'
    | 'arch'
    | 'plinth'
    | 'plinth_box'
    | 'steps_round'
    | 'cylinder'
    | 'card',
  name: string,
  position: Triple,
  scale: number | Triple,
  material: SceneObject['material'],
  more: Partial<Pick<SceneObject, 'rotation' | 'motion'>> = {},
): SceneObject {
  return {
    id: newId('object'),
    source: { kind: 'catalog', key },
    name,
    position,
    rotation: [0, 0, 0],
    scale: typeof scale === 'number' ? [scale, scale, scale] : scale,
    material,
    ...more,
  };
}
/** Puts a thing into a place of the set: where its foot is, and the room it may take. */
const place = (c: Chosen, foot: Triple, height: number, reach: number, say: Say) =>
  standing(c, foot, scaleFor(c.key, height, reach), say);
const single = (c: Chosen) => partsOf(c.key) === 1;
/** Single things drift. Things of several parts would fall apart, so they stand still. */
const drifting = (objects: SceneObject[], motion: NonNullable<SceneObject['motion']>) =>
  objects.length === 1 ? objects.map((o) => ({ ...o, motion })) : objects;
const turned = (objects: SceneObject[], rotation: Triple) =>
  objects.length === 1 ? objects.map((o) => ({ ...o, rotation })) : objects;

/** The things a set has room for, in the order of their importance. */
function fitting(subjects: Chosen[], most: number, objects: number): Chosen[] {
  const out: Chosen[] = [];
  let left = objects;
  for (const s of subjects) {
    if (out.length >= most) break;
    if (partsOf(s.key) > left) continue;
    out.push(s);
    left -= partsOf(s.key);
  }
  return out;
}

export interface LookInput {
  /** The color of the business. */
  color: string;
  dark?: boolean;
  /** One to three things; the first is what the site is about. */
  subjects: Chosen[];
  say: Say;
  /** The sections of the page, for the looks whose 3D follows the text. */
  sectionIds: string[];
}
interface Look {
  colors(color: string): Colors;
  scene(i: LookInput): SceneDraft;
}

const SCREENS: readonly SubjectKey[] = ['phone', 'tablet', 'laptop', 'browser'];
const BUILDINGS: readonly SubjectKey[] = ['house', 'tower', 'mountain', 'arch'];

const LOOKS: Record<TemplateKey, Look> = {
  /** A black room with a mirror for a floor. */
  launch: {
    colors: night,
    scene({ color, subjects, say }) {
      const line = bright(color);
      const [main, ...rest] = fitting(subjects, 2, MAX - 2);
      const beside = rest[0];
      return {
        preset: 'product_turntable',
        display: behind,
        camera: { fov: 26, distance: 7.6, height: 1.25, azimuth: 24, shift: [-1, 3] },
        lighting: { preset: 'studio', intensity: 0.85, angle: 0 },
        motion: turning(1.2),
        background: { color: '#050505' },
        stage: {
          floor: 'mirror',
          shadow: 'none',
          backdrop: 'spot',
          glow: tint('#232326', color, 0.16),
          level: -1,
        },
        objects: [
          piece('plinth', say(['台', 'Plinth', '받침대']), [0, -1, 0], [1.34, 0.3, 1.34], {
            kind: 'satin',
            color: '#161618',
          }),
          // Mostly under the plinth: what is seen of it is a line of light
          piece(
            'ring',
            say(['光の線', 'Line of light', '빛의 선']),
            [0, -0.99, 0],
            [1.52, 1.52, 0.2],
            { kind: 'glow', color: line },
            { rotation: [90, 0, 0] },
          ),
          ...place(main!, [beside ? -0.3 : 0, -0.898, 0], 1.85, beside ? 0.95 : 1.15, say),
          ...(beside ? place(beside, [0.94, -0.898, 0.36], 0.9, 0.44, say) : []),
        ],
        mobile: { quality: 'medium', distance: 9.2, azimuth: 24 },
      };
    },
  },

  /** The subject comes apart and closes again while the page scrolls. */
  story: {
    colors: (c) => ({
      ...LIGHT,
      primary: deep(c),
      background: tint('#f6f6f5', c, 0.025),
      surface: tint('#ebebea', c, 0.07),
    }),
    scene({ color, subjects, say, sectionIds }) {
      const [main] = subjects;
      const objects = place(main!, [0, -1, 0], 2.05, 1.3, say);
      const mid = objects.reduce((n, o) => n + o.position[1], 0) / objects.length;
      // Parts that share one middle, like those of a gear, are drawn out along the axis instead
      const flat = objects.every(
        (o) => Math.hypot(...o.position.map((v, i) => v - [0, mid, 0][i]!)) < 0.05,
      );
      const layers = [...new Set(objects.map((o) => o.name))];
      const open = objects.map((o): Triple => {
        const [x, y, z] = o.position;
        return flat
          ? [x, y, round(z + (layers.indexOf(o.name) - (layers.length - 1) / 2) * 0.8)]
          : [round(x * 1.5), round(mid + (y - mid) * 1.65), round(z * 1.5)];
      });
      const views: { azimuth: number; elevation: number; distance: number; open: boolean }[] = [
        { azimuth: 24, elevation: 15, distance: 6.9, open: false },
        { azimuth: 58, elevation: 12, distance: 8.4, open: true },
        { azimuth: 112, elevation: 26, distance: 7.4, open: true },
        { azimuth: 204, elevation: 30, distance: 7, open: false },
        { azimuth: 330, elevation: 14, distance: 6.7, open: false },
      ];
      const steps: Scene['steps'] = sectionIds.slice(0, views.length).map((sectionId, i) => {
        const { open: apart, ...camera } = views[i]!;
        return {
          id: newId('item'),
          sectionId,
          caption: '',
          camera,
          ...(objects.length > 1
            ? {
                poses: objects.map((o, n) => ({
                  objectId: o.id,
                  position: apart ? open[n]! : o.position,
                })),
              }
            : {}),
        };
      });
      return {
        preset: 'scroll_explainer',
        display: { desktop: 'story', mobile: 'backdrop' },
        camera: { fov: 26, distance: 6.9, height: 1.2 },
        lighting: { preset: 'studio', intensity: 1 },
        motion: { autoRotate: false, rotateSpeed: 0, scrollLinked: true },
        background: { color: tint('#e0e1e1', color, 0.1) },
        stage: {
          shadow: 'contact',
          backdrop: 'spot',
          glow: tint('#f6f6f5', color, 0.03),
          level: -1.5,
        },
        objects,
        steps,
        mobile: { quality: 'medium' },
      };
    },
  },

  /** Screens and things, drifting. */
  app: {
    colors: (c) => ({
      ...LIGHT,
      primary: deep(c),
      background: tint('#f8f8f6', c, 0.02),
      surface: tint('#ebebe8', c, 0.06),
    }),
    scene({ color, subjects, say }) {
      const screen = subjects.find((s) => SCREENS.includes(s.key)) ?? { key: 'phone' as const };
      const other = fitting(
        subjects.filter((s) => s !== screen),
        1,
        MAX - 2,
      )[0];
      const wide = screen.key === 'laptop' || screen.key === 'browser';
      const float = (speed: number) => ({ kind: 'float' as const, speed, amount: 0.8 });
      const back: Chosen = { key: wide ? 'phone' : screen.key, color: tint('#dcdcd9', color, 0.1) };
      return {
        preset: 'product_turntable',
        display: behind,
        camera: { fov: 26, distance: 7.5, height: 0.6, azimuth: 0 },
        lighting: { preset: 'studio', intensity: 1.05 },
        motion: still,
        background: { color: tint('#e9e9e6', color, 0.12) },
        stage: {
          shadow: 'contact',
          backdrop: 'spot',
          glow: tint('#f9f9f7', color, 0.04),
          level: -1.5,
        },
        objects: [
          ...drifting(
            turned(
              place(
                screen,
                [other || wide ? 0.5 : 0.32, wide ? -0.9 : -1.1, wide ? 0 : 0.4],
                2.25,
                wide ? 1.3 : 1,
                say,
              ),
              [-4, -22, 4],
            ),
            float(0.8),
          ),
          ...(other
            ? place(other, [wide ? -1.16 : -0.86, -1.5, 0.2], 1.5, wide ? 0.66 : 0.78, say)
            : drifting(
                turned(
                  place(
                    back,
                    wide ? [-1.12, -1.15, 0.75] : [-0.78, -1.1, -0.7],
                    wide ? 1.5 : 2,
                    1,
                    say,
                  ),
                  [-4, 26, -5],
                ),
                float(0.7),
              )),
          piece(
            'card',
            say(['カード', 'Card', '카드']),
            [other || wide ? 1.3 : -0.42, -0.95, 1.1],
            0.44,
            { kind: 'satin', color: deep(color) },
            { rotation: [-26, 22, 8], motion: float(1) },
          ),
        ],
        mobile: { quality: 'medium', distance: 8.8 },
      };
    },
  },

  /** One color for the whole set; the things on it are all that differs. */
  shop: {
    colors: (c) => ({
      ...LIGHT,
      primary: deep(c),
      secondary: c,
      background: tint('#fdfdfa', c, 0.05),
      surface: tint('#f8f8f3', c, 0.15),
      text: deep(tint(INK, c, 0.14)),
      mutedText: until(tint('#5c5c58', c, 0.14), '#141414', '#ffffff', 6),
    }),
    scene({ color, subjects, say }) {
      const wall = tint('#f4f4ee', color, 0.3);
      const set = { kind: 'matte' as const, color: tint('#f8f8f3', color, 0.24) };
      const shown = fitting(subjects, 3, MAX - 2);
      const top = -0.568;
      const spots: [Triple, number, number][] =
        shown.length === 1
          ? [[[0, top, 0], 1.5, 0.88]]
          : [
              [[-0.42, top, -0.1], 1.3, 0.62],
              [[0.56, top, 0.26], 0.84, 0.4],
              [[-1.02, -1, 0.98], 0.5, 0.3],
            ];
      return {
        preset: 'product_turntable',
        display: behind,
        camera: { fov: 24, distance: 9, height: 2, azimuth: 14, shift: [-3, 1] },
        lighting: { preset: 'daylight', intensity: 1 },
        motion: still,
        background: { color: wall },
        stage: {
          shadow: 'cast',
          floor: 'none',
          backdrop: 'horizon',
          glow: tint('#fbfbf7', color, 0.18),
          level: -1,
        },
        objects: [
          piece(
            'steps_round',
            say(['陳列台', 'Display stand', '진열대']),
            [0, -1, 0],
            [0.92, 0.9, 0.92],
            set,
          ),
          piece(
            'arch',
            say(['奥の門', 'Arch behind', '뒤쪽 아치']),
            [0.35, 0.14, -1.35],
            [1.25, 1.24, 1],
            set,
          ),
          ...shown.flatMap((s, i) => {
            const [foot, height, reach] = spots[i]!;
            return place(s, foot, height, reach, say);
          }),
        ],
        mobile: { quality: 'medium', distance: 11 },
      };
    },
  },

  /** One thing on white. */
  studio: {
    colors: (c) => ({
      ...LIGHT,
      primary: deep(c),
      background: paper(c),
      surface: tint('#ffffff', c, 0.15),
      text: deep(tint(INK, c, 0.15)),
      mutedText: until(tint('#5c5c5c', c, 0.15), '#0c0c0e', paper(c), 5.5),
    }),
    scene({ color, subjects, say }) {
      const [main] = subjects;
      const alone = single(main!);
      const objects = place(main!, [0, alone ? -1.2 : -1.25, 0], 2.4, 1.25, say);
      return {
        preset: 'product_turntable',
        display: behind,
        camera: { fov: 26, distance: 8.5, height: 0.8, azimuth: 22, shift: [4, 0] },
        lighting: { preset: 'studio', intensity: 1.1 },
        motion: alone ? still : turning(1.4),
        background: { color: paper(color) },
        stage: { shadow: 'contact', level: alone ? -1.7 : -1.25 },
        objects: drifting(objects, { kind: 'follow', speed: 1, amount: 1.2 }),
        mobile: { quality: 'medium', distance: 9 },
      };
    },
  },

  /** Outdoors, in daylight, before a wide sky. */
  corporate: {
    colors: (c) => ({
      ...LIGHT,
      primary: deep(c),
      surface: tint('#f5f6f6', c, 0.05),
      text: deep(tint(INK, c, 0.12)),
    }),
    scene({ color, subjects, say }) {
      const wall = { kind: 'matte' as const, color: tint('#f1f2f2', color, 0.05) };
      const [main, beside] = fitting(subjects, 2, MAX - 2);
      const building = BUILDINGS.includes(main!.key);
      return {
        preset: 'product_turntable',
        display: behind,
        camera: {
          fov: 22,
          distance: building ? 10.6 : 11,
          height: 2.6,
          azimuth: 24,
          shift: [0, 1],
        },
        lighting: { preset: 'daylight', intensity: 1, angle: 12 },
        motion: still,
        background: { color: tint('#dbe2e5', color, 0.2) },
        stage: {
          shadow: 'cast',
          backdrop: 'horizon',
          glow: tint('#eef2f3', color, 0.1),
          level: -1,
        },
        objects: building
          ? [
              ...place(main!, [0, -1, 0], 2.3, 1.7, say),
              ...(beside ? place(beside, [1.5, -1, 1.2], 0.8, 0.5, say) : []),
            ]
          : [
              piece(
                'arch',
                say(['奥の門', 'Arch behind', '뒤쪽 아치']),
                [0.1, 0.33, -0.95],
                [1.5, 1.45, 1.5],
                wall,
              ),
              piece(
                'plinth',
                say(['台', 'Plinth', '받침대']),
                [0, -1, 0.35],
                [1.02, 0.8, 1.02],
                wall,
              ),
              ...place(main!, [0, -0.728, 0.35], 1.5, 0.92, say),
              ...(beside ? place(beside, [-1.5, -1, 0.5], 0.95, 0.46, say) : []),
            ],
        mobile: { quality: 'medium', distance: 12.5 },
      };
    },
  },

  /** Three plinths in a quiet room. */
  showroom: {
    colors: (c) => ({
      ...LIGHT,
      primary: deep(c),
      background: tint('#f4f2ee', c, 0.03),
      surface: tint('#e9e6e0', c, 0.06),
      text: '#1c1a17',
      mutedText: '#605b53',
    }),
    scene({ color, subjects, say }) {
      const stone = { kind: 'matte' as const, color: tint('#f1efeb', color, 0.03) };
      const shown = fitting(subjects, 3, MAX - 3);
      // Where fewer things are shown, plaster forms in the color of the room keep them company and say nothing
      const form = (key: 'sphere' | 'torus', foot: Triple, height: number) =>
        place({ key, color: stone.color, finish: 'matte' }, foot, height, 0.6, say).map((o) => ({
          ...o,
          name: say(['飾り', 'Ornament', '장식']),
        }));
      const spots: { at: Triple; tall: number; top: number }[] = [
        { at: [0, -1, 0.35], tall: 2.1, top: -0.118 },
        { at: [-1.55, -1, -0.25], tall: 1.5, top: -0.37 },
        { at: [1.55, -1, -0.25], tall: 1.5, top: -0.37 },
      ];
      const names = [
        say(['中央の台', 'Plinth, middle', '가운데 받침대']),
        say(['左の台', 'Plinth, left', '왼쪽 받침대']),
        say(['右の台', 'Plinth, right', '오른쪽 받침대']),
      ];
      return {
        preset: 'spatial_exhibit',
        display: behind,
        camera: { fov: 30, distance: 6.5, height: 1.2, azimuth: 6 },
        lighting: { preset: 'studio', intensity: 1 },
        motion: turning(0.3),
        background: { color: tint('#dcd9d3', color, 0.06) },
        stage: { shadow: 'contact', glow: tint('#f3f1ec', color, 0.03), level: -1 },
        objects: [
          ...spots.slice(0, Math.max(shown.length, 2)).flatMap(({ at, tall, top }, i) => {
            const foot: Triple = [at[0], top, at[2]];
            return [
              piece('plinth_box', names[i]!, at, [0.5, tall, 0.5], stone),
              ...(shown[i]
                ? place(shown[i], foot, i ? 0.88 : 1.02, 0.48, say)
                : form('sphere', foot, 0.74)),
            ];
          }),
          ...(shown.length < 3 ? form('torus', spots[2]!.at, 1.24) : []),
        ],
        mobile: { quality: 'medium', distance: 11.5 },
      };
    },
  },

  /** One loud color behind everything. */
  event: {
    colors: (c) => ({
      ...LIGHT,
      primary: '#0f0f0f',
      secondary: deep(c),
      background: tint('#fffefa', loud(c), 0.05),
      surface: loud(c),
      text: '#0f0f0f',
      mutedText: '#47443c',
    }),
    scene({ color, subjects, say }) {
      const ground = loud(color);
      const [first] = fitting(subjects, 1, MAX - 3);
      // A thing in the color of the wall behind it would not be seen
      const main: Chosen =
        near(first!.color ?? colorOf(first!.key), ground) && !first!.finish
          ? { ...first!, color: '#ffffff' }
          : first!;
      const white = { kind: 'gloss' as const, color: '#ffffff' };
      const float = (speed: number) => ({ kind: 'float' as const, speed, amount: 1.2 });
      return {
        preset: 'product_turntable',
        display: behind,
        camera: { fov: 28, distance: 7.9, height: 0.7, azimuth: 12 },
        lighting: { preset: 'studio', intensity: 1.05 },
        motion: still,
        background: { color: ground },
        stage: { shadow: 'contact', level: -1.15 },
        objects: [
          ...drifting(turned(place(main, [0.1, -0.95, 0], 2.15, 1.3, say), [0, -14, 6]), {
            kind: 'follow',
            speed: 1,
            amount: 1,
          }),
          piece('ring', say(['輪', 'Ring', '고리']), [-1.35, -0.6, 0.5], [0.4, 0.4, 2], white, {
            rotation: [20, 30, 0],
            motion: float(0.9),
          }),
          piece(
            'plus',
            say(['十字', 'Cross', '십자']),
            [1.5, -0.55, 0.3],
            0.32,
            { kind: 'gloss', color: '#0f0f0f' },
            {
              rotation: [10, -26, 14],
              motion: float(1.1),
            },
          ),
          piece('sphere', say(['球', 'Ball', '공']), [1.4, 1.2, -0.4], 0.22, white, {
            motion: float(0.8),
          }),
        ],
        mobile: { quality: 'medium', distance: 9 },
      };
    },
  },
};

/** The same set after dark. */
function atNight(scene: SceneDraft, color: string): SceneDraft {
  const dim = (o: SceneObject): SceneObject => {
    const key = o.source.kind === 'catalog' ? o.source.key : null;
    const set = key === 'plinth' || key === 'plinth_box' || key === 'steps_round' || key === 'arch';
    return set && o.material?.kind === 'matte'
      ? { ...o, material: { ...o.material, color: tint('#55555a', color, 0.2) } }
      : o;
  };
  return {
    ...scene,
    lighting: { ...scene.lighting, preset: 'studio', intensity: 0.8 },
    background: { color: tint('#121214', color, 0.06) },
    stage: { ...scene.stage, glow: tint('#303035', color, 0.22) },
    objects: scene.objects?.map(dim),
  };
}

export function lookColors(key: TemplateKey, color: string, dark = false): Colors {
  return dark ? night(color) : LOOKS[key].colors(color);
}
export function lookScene(key: TemplateKey, input: LookInput): SceneDraft {
  const scene = LOOKS[key].scene(input);
  return input.dark && key !== 'launch' ? atNight(scene, input.color) : scene;
}
/** How the first view shows its things: placed, turning, told step by step while the page scrolls, or as a room. */
export const SHOWS = ['thing', 'turn', 'scroll', 'room'] as const;
export type Show = (typeof SHOWS)[number];

/** Where the camera goes from the place that the look gives it: degrees around, degrees up, share of the distance. */
const WALK: [number, number, number][] = [
  [0, 0, 1],
  [20, 5, 0.95],
  [-16, 9, 0.98],
  [12, 2, 0.9],
  [-8, 6, 1],
];
/** The set of a look with a camera that walks through it beside the text. */
function lookWalk(key: TemplateKey, input: LookInput): SceneDraft {
  const { hotspots: _hotspots, ...set } = lookScene(key, input);
  const { height, azimuth = 0 } = set.camera;
  // Three plinths, and a screen with something beside it, are wider than the place beside the text
  const distance = set.camera.distance * (key === 'showroom' ? 1.4 : key === 'app' ? 1.15 : 1);
  const elevation = (Math.atan2(height, set.camera.distance) * 180) / Math.PI;
  return {
    ...set,
    preset: 'scroll_explainer',
    display: { desktop: 'story', mobile: 'backdrop' },
    motion: { ...still, scrollLinked: true },
    steps: input.sectionIds.slice(0, WALK.length).map((sectionId, i) => {
      const [around, up, near] = WALK[i]!;
      return {
        id: newId('item'),
        sectionId,
        caption: '',
        camera: {
          azimuth: round(azimuth + around),
          elevation: round(elevation + up),
          distance: round(distance * near),
        },
      };
    }),
  };
}

/** The first view of a site, in the set of its look. */
export function lookHome(key: TemplateKey, input: LookInput, show: Show): SceneDraft {
  if (show === 'room') return lookScene('showroom', input);
  if (show === 'scroll') return key === 'story' ? lookScene(key, input) : lookWalk(key, input);
  // What has to be seen from all sides stands alone, as a set would pass in front of it. The same holds for a thing
  // that would come apart with the page
  if (key === 'story' || (show === 'turn' && key !== 'launch')) return lookDetail(key, input);
  const scene = lookScene(key, input);
  return key === 'showroom' ? { ...scene, preset: 'product_turntable', motion: still } : scene;
}

/** The floor under a thing that stands alone. No set has the same, so a site tells by it that its thing stands alone. */
export const ALONE = -1.1;
/** The main thing alone in the same place, for a page about it: closer, from another side, and slowly turning. */
export function lookDetail(key: TemplateKey, input: LookInput): SceneDraft {
  const { steps: _steps, ...set } = lookScene(key, input);
  const main = input.subjects[0]!;
  // It must not vanish before a wall in its own color
  const lost = !main.finish && near(main.color ?? colorOf(main.key), set.background!.color!);
  const shown = lost ? { ...main, color: '#ffffff' } : main;
  const { azimuth = 0, shift: _shift, ...camera } = set.camera;
  return {
    ...set,
    preset: 'product_turntable',
    display: behind,
    camera: { ...camera, azimuth: azimuth + 24 },
    motion: turning(2),
    stage: { ...set.stage, level: ALONE },
    objects: place(shown, [0, ALONE, 0], 2, 1.2, input.say),
  };
}

/* ---- the layout ---------------------------------------------------------------------------- */

type SectionKind =
  | 'hero'
  | 'text'
  | 'features'
  | 'specs'
  | 'cases'
  | 'faq'
  | 'cta'
  | 'contact_form';
const HIGH: SectionStyle = { padTop: 72 };
const ROWS: SectionStyle = { variant: 'rows' };
const LIST: SectionStyle = { variant: 'list' };
const SPLIT: SectionStyle = { variant: 'split' };
/** How the sections of the looks are arranged, where not in two columns. */
const LAYOUT: Record<TemplateKey, Partial<Record<SectionKind, SectionStyle>>> = {
  launch: { features: ROWS, cases: LIST },
  // The text stands beside the 3D, which needs the other half
  story: { features: ROWS, text: {}, specs: {}, faq: {}, cases: LIST },
  app: { features: { columns: 3 }, cases: LIST },
  shop: { features: LIST, cases: LIST },
  studio: { features: { columns: 3 }, cases: LIST },
  corporate: { features: LIST, cases: LIST },
  showroom: {
    hero: {
      textAlign: 'center',
      valign: 'start',
      padTop: 108,
      mobile: { textAlign: 'start', padTop: 100, padBottom: 36 },
    },
    features: ROWS,
    cases: LIST,
  },
  event: { features: ROWS, cases: LIST },
};
/** The section of a page that stands on the second color. One is enough to give a page a rhythm. */
const FILLED: Partial<Record<TemplateKey, SectionKind>> = {
  shop: 'specs',
  corporate: 'text',
  event: 'specs',
  studio: 'specs',
};

/** The styles of the sections of a page, in their order. */
export function lookStyles(
  key: TemplateKey,
  types: SectionKind[],
  page: { home: boolean; surface: string },
): (SectionStyle | undefined)[] {
  let filled = false;
  return types.map((type, i) => {
    const base: SectionStyle =
      LAYOUT[key][type] ?? (type === 'hero' || type === 'cta' ? {} : SPLIT);
    const fill = !filled && !(i === 0) && FILLED[key] === type;
    if (fill) filled = true;
    const style: SectionStyle = {
      ...base,
      ...(!page.home && i === 0 && type !== 'hero' ? HIGH : {}),
      ...(fill ? { background: { kind: 'color', color: page.surface } } : {}),
    };
    return Object.keys(style).length ? style : undefined;
  });
}

/** Whether a color can be told from gray, so that a page can be built on it. */
export const isColor = (hex: string): boolean => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
  return Math.max(r, g, b) - Math.min(r, g, b) > 24 && luminance(hex) > 0.004;
};
