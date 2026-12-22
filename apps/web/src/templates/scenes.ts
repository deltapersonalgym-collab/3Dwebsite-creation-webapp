/**
 * The 3D sets of the templates, built from the object catalog only: a new site moves in 3D before the
 * customer has uploaded anything.
 *
 * Units: the subject is about 2 high, the floor lies at -1. Angles are degrees.
 */
import {
  newId,
  SITE_LANGS,
  type ObjectKey,
  type Scene,
  type SceneMaterial,
  type SceneObject,
  type SiteLang,
  type StepPose,
} from '@mirai/site-schema';

type Triple = [number, number, number];
/** Japanese, English, Korean. */
type Words = [ja: string, en: string, ko: string];
/** Picks the language of the site. */
export type Say = (words: Words) => string;
export const sayIn =
  (lang: SiteLang): Say =>
  (words) =>
    words[SITE_LANGS.indexOf(lang)]!;
type Finish = [kind: SceneMaterial['kind'], color?: string, roughness?: number];

const material = ([kind, color, roughness]: Finish): SceneMaterial => ({
  kind,
  ...(color ? { color } : {}),
  ...(roughness === undefined ? {} : { roughness }),
});

function put(
  key: ObjectKey,
  position: Triple,
  scale: number | Triple,
  o: {
    turn?: Triple;
    as?: Finish;
    move?: SceneObject['motion'];
    /** For parts whose shape does not say what they stand for. */
    name?: string;
  } = {},
): SceneObject {
  return {
    id: newId('object'),
    source: { kind: 'catalog', key },
    position,
    rotation: o.turn ?? [0, 0, 0],
    scale: typeof scale === 'number' ? [scale, scale, scale] : scale,
    ...(o.name ? { name: o.name } : {}),
    ...(o.as ? { material: material(o.as) } : {}),
    ...(o.move ? { motion: o.move } : {}),
  };
}
const float = (speed = 1, amount = 1): SceneObject['motion'] => ({ kind: 'float', speed, amount });
const follow = (amount = 1): SceneObject['motion'] => ({ kind: 'follow', speed: 1, amount });

export type SceneDraft = Omit<Scene, 'id' | 'alt'>;
const still = { autoRotate: false, rotateSpeed: 0, scrollLinked: false };

/** A cylinder wrapped in cloth with a line of light under its metal lid, on a dark mirror. */
export function speaker(say: Say): SceneDraft {
  return {
    preset: 'product_turntable',
    display: { desktop: 'backdrop', mobile: 'backdrop' },
    camera: { fov: 26, distance: 7.4, height: 1.15, azimuth: 24, shift: [22, 3] },
    lighting: { preset: 'noir', intensity: 1.25, angle: 0 },
    motion: { autoRotate: true, rotateSpeed: 1.5, scrollLinked: false },
    background: { color: '#050505' },
    stage: { floor: 'mirror', shadow: 'none', backdrop: 'spot', glow: '#26262a', level: -1 },
    objects: [
      put('cylinder', [0, -0.965, 0], [0.92, 0.045, 0.92], {
        name: say(['台座', 'Foot', '받침']),
        as: ['rubber', '#0c0c0d'],
      }),
      put('cylinder', [0, -0.07, 0], [0.96, 1.08, 0.96], {
        name: say(['本体', 'Body', '본체']),
        as: ['fabric', '#5d5d64'],
      }),
      put('ring', [0, 0.812, 0], [0.7, 0.7, 0.5], {
        name: say(['光の輪', 'Light ring', '빛의 고리']),
        turn: [90, 0, 0],
        as: ['glow', '#ff8a4a'],
      }),
      put('disc', [0, 0.87, 0], [0.7, 0.7, 0.5], {
        name: say(['天板', 'Top plate', '윗판']),
        turn: [-90, 0, 0],
        as: ['steel', '#cfd0d3'],
      }),
    ],
    mobile: { quality: 'medium', distance: 8.6, azimuth: 24 },
  };
}

/** Two phones and a card, drifting. */
export function app(say: Say): SceneDraft {
  return {
    preset: 'product_turntable',
    display: { desktop: 'backdrop', mobile: 'backdrop' },
    camera: { fov: 26, distance: 7.3, height: 0.5, azimuth: 0 },
    lighting: { preset: 'studio', intensity: 1.05 },
    motion: still,
    background: { color: '#e8e8e4' },
    stage: { shadow: 'contact', backdrop: 'spot', glow: '#f7f7f4', level: -1.5 },
    objects: [
      put('phone', [0.32, 0.02, 0.5], 1.12, {
        name: say(['手前のスマホ', 'Front phone', '앞쪽 휴대폰']),
        turn: [-4, -24, 5],
        move: float(0.8, 0.7),
      }),
      put('phone', [-0.72, -0.12, -0.7], 1, {
        name: say(['奥のスマホ', 'Back phone', '뒤쪽 휴대폰']),
        turn: [-4, 26, -5],
        as: ['satin', '#d6d6d3'],
        move: float(0.7, 0.8),
      }),
      put('card', [-0.42, -0.86, 0.95], 0.5, { turn: [-28, 22, 8], move: float(1, 1) }),
    ],
    mobile: { quality: 'medium', distance: 8.4 },
  };
}

/** One color for the whole set; the products are the only things that differ. */
export function shop(say: Say): SceneDraft {
  const set: Finish = ['matte', '#bccaa4'];
  return {
    preset: 'product_turntable',
    display: { desktop: 'backdrop', mobile: 'backdrop' },
    camera: { fov: 24, distance: 9, height: 2, azimuth: 14, shift: [20, 1] },
    lighting: { preset: 'daylight', intensity: 1 },
    motion: still,
    background: { color: '#b9c8a0' },
    stage: { shadow: 'cast', floor: 'none', backdrop: 'horizon', glow: '#cbd8b5', level: -1 },
    objects: [
      put('steps_round', [0, -1, 0], [0.92, 0.9, 0.92], {
        name: say(['陳列台', 'Display stand', '진열대']),
        as: set,
      }),
      put('arch', [0.35, 0.14, -1.35], [1.25, 1.24, 1], {
        name: say(['奥の門', 'Arch behind', '뒤쪽 아치']),
        as: set,
      }),
      put('package', [-0.36, 0.032, -0.08], 0.75, {
        name: say(['箱の商品', 'Boxed product', '상자 상품']),
        turn: [0, -14, 0],
        as: ['matte', '#f6f4ec'],
      }),
      put('can', [0.5, -0.1, 0.3], 0.51, {
        name: say(['缶の商品', 'Canned product', '캔 상품']),
        turn: [0, 10, 0],
        as: ['satin', '#2f4a2a'],
      }),
      put('sphere', [-0.98, -0.716, 0.92], 0.14, {
        name: say(['飾りの球', 'Accent ball', '장식 구슬']),
        as: ['gloss', '#e8592b'],
      }),
    ],
    mobile: { quality: 'medium', distance: 11 },
  };
}

/** One black knot and a steel ring on white, turning towards the pointer. */
export function sculpture(say: Say): SceneDraft {
  return {
    preset: 'product_turntable',
    display: { desktop: 'backdrop', mobile: 'backdrop' },
    camera: { fov: 26, distance: 8.5, height: 0.5, azimuth: 10, shift: [27, 0] },
    lighting: { preset: 'studio', intensity: 1.1 },
    motion: still,
    background: { color: '#ffffff' },
    stage: { shadow: 'contact', level: -1.7 },
    objects: [
      put('knot', [0, 0, 0], 1.12, {
        name: say(['黒い結び目', 'Black knot', '검은 매듭']),
        as: ['obsidian'],
        move: follow(1.2),
      }),
      put('ring', [0, 0, 0], [1.55, 1.55, 1.2], {
        name: say(['回る輪', 'Turning ring', '도는 고리']),
        turn: [64, 18, 0],
        as: ['chrome'],
        move: { kind: 'spin', speed: 0.4, amount: 1 },
      }),
    ],
    mobile: { quality: 'medium', distance: 8.4 },
  };
}

/** Three pieces on plinths in a quiet room. */
export function room(
  say: Say,
  targets: { label: string; sectionId: string }[],
  /** What stands on the plinths, from left to right. */
  pieces: string[] = [],
): SceneDraft {
  const stone: Finish = ['matte', '#efede9'];
  const plinth = ([ja, en, ko]: Words) => say([`${ja}の台`, `Plinth, ${en}`, `${ko} 받침대`]);
  const spots: Triple[] = [
    [-1.55, 0.66, -0.25],
    [0, 0.98, 0.35],
    [1.55, 0.78, -0.25],
  ];
  return {
    preset: 'spatial_exhibit',
    display: { desktop: 'backdrop', mobile: 'backdrop' },
    camera: { fov: 30, distance: 9.6, height: 1.5, azimuth: 6, shift: [0, -20] },
    lighting: { preset: 'studio', intensity: 1 },
    motion: { autoRotate: true, rotateSpeed: 0.3, scrollLinked: false },
    background: { color: '#d8d5cf' },
    stage: { shadow: 'contact', glow: '#f0eee9', level: -1 },
    objects: [
      put('plinth_box', [-1.55, -1, -0.25], [0.46, 1.5, 0.46], {
        name: plinth(['左', 'left', '왼쪽']),
        as: stone,
      }),
      put('sphere', [-1.55, 0.05, -0.25], 0.42, {
        name: pieces[0],
        as: ['gloss', '#d8382b'],
      }),
      put('plinth_box', [0, -1, 0.35], [0.5, 2.1, 0.5], {
        name: plinth(['中央', 'middle', '가운데']),
        as: stone,
      }),
      put('ring', [0, 0.36, 0.35], [0.48, 0.48, 0.9], {
        name: pieces[1],
        turn: [0, 24, 0],
        as: ['chrome'],
      }),
      put('plinth_box', [1.55, -1, -0.25], [0.46, 1.5, 0.46], {
        name: plinth(['右', 'right', '오른쪽']),
        as: stone,
      }),
      put('knot', [1.55, 0.1, -0.25], 0.42, {
        name: pieces[2],
        turn: [0, 30, 0],
        as: ['obsidian'],
      }),
    ],
    hotspots: targets.map((t, i) => ({
      id: newId('item'),
      label: t.label,
      position: spots[i]!,
      target: { type: 'section', sectionId: t.sectionId },
    })),
    mobile: { quality: 'medium', distance: 11.5 },
  };
}

/** A stack of parts that comes apart and closes again while the page scrolls. */
export function exploded(say: Say, sectionIds: string[], captions: string[]): SceneDraft {
  const parts: [Words, ObjectKey, y: number, open: number, Triple, turn: Triple, Finish][] = [
    [
      ['ふた', 'Lid', '뚜껑'],
      'cylinder',
      0.43,
      1.42,
      [1.25, 0.13, 1.25],
      [0, 0, 0],
      ['gloss', '#101012'],
    ],
    [
      ['ガラス', 'Glass', '유리'],
      'cylinder',
      0.3,
      0.88,
      [1.18, 0.04, 1.18],
      [0, 0, 0],
      ['glass', '#cfe4ea'],
    ],
    [['コイル', 'Coil', '코일'], 'torus', 0.17, 0.42, [0.72, 0.72, 0.42], [90, 0, 0], ['copper']],
    [['枠', 'Frame', '테두리'], 'ring', 0.05, 0.02, [0.86, 0.86, 1.1], [90, 0, 0], ['chrome']],
    [
      ['基板', 'Board', '기판'],
      'cylinder',
      -0.05,
      -0.36,
      [1.14, 0.05, 1.14],
      [0, 0, 0],
      ['satin', '#1d5a45'],
    ],
    [
      ['本体', 'Body', '본체'],
      'cylinder',
      -0.3,
      -0.92,
      [1.25, 0.26, 1.25],
      [0, 0, 0],
      ['steel', '#c9cacd'],
    ],
  ];
  const objects = parts.map(([name, key, y, , scale, turn, as]) =>
    put(key, [0, y, 0], scale, { name: say(name), turn, as }),
  );
  const at = (open: boolean): StepPose[] =>
    objects.map((o, i) => ({
      objectId: o.id,
      position: [0, open ? parts[i]![3] : parts[i]![2], 0],
    }));
  const cameras: Scene['steps'] = [
    {
      id: newId('item'),
      caption: '',
      camera: { azimuth: 24, elevation: 16, distance: 6.4 },
      poses: at(false),
    },
    {
      id: newId('item'),
      caption: '',
      camera: { azimuth: 52, elevation: 14, distance: 8 },
      poses: at(true),
    },
    {
      id: newId('item'),
      caption: '',
      camera: {
        azimuth: 104,
        elevation: 24,
        distance: 5.6,
        target: [0, 0.3, 0],
      },
      poses: at(true),
    },
    {
      id: newId('item'),
      caption: '',
      camera: { azimuth: 200, elevation: 34, distance: 6.6 },
      poses: at(false),
    },
  ];
  return {
    preset: 'scroll_explainer',
    display: { desktop: 'story', mobile: 'backdrop' },
    camera: { fov: 26, distance: 6.4, height: 1.2 },
    lighting: { preset: 'studio', intensity: 1 },
    motion: { autoRotate: false, rotateSpeed: 0, scrollLinked: true },
    background: { color: '#dfe1e2' },
    stage: { shadow: 'contact', backdrop: 'spot', glow: '#f4f5f5', level: -1.5 },
    objects,
    steps: cameras.map((s, i) => ({ ...s, sectionId: sectionIds[i], caption: captions[i] ?? '' })),
    mobile: { quality: 'medium' },
  };
}

/** Arches, stairs and a column in daylight. */
export function architecture(say: Say): SceneDraft {
  const wall: Finish = ['matte', '#e9edef'];
  return {
    preset: 'product_turntable',
    display: { desktop: 'backdrop', mobile: 'backdrop' },
    camera: { fov: 22, distance: 12.2, height: 3, azimuth: 26, shift: [23, 1] },
    lighting: { preset: 'daylight', intensity: 1, angle: 12 },
    motion: still,
    background: { color: '#c9d6de' },
    stage: { shadow: 'cast', backdrop: 'horizon', glow: '#dfe8ed', level: -1 },
    objects: [
      put('arch', [-0.15, 0.2, -0.7], [1.3, 1.3, 1.5], {
        name: say(['奥の門', 'Arch behind', '뒤쪽 아치']),
        as: wall,
      }),
      put('arch', [1.05, -0.17, -0.1], [0.9, 0.9, 1.4], {
        name: say(['手前の門', 'Arch in front', '앞쪽 아치']),
        turn: [0, 90, 0],
        as: wall,
      }),
      put('stairs', [-0.1, -0.505, 0.42], [0.9, 0.9, 0.9], { as: wall }),
      put('cylinder', [-1.28, -0.44, 0.35], [0.2, 0.7, 0.2], {
        name: say(['柱', 'Column', '기둥']),
        as: wall,
      }),
      put('sphere', [-1.28, 0.34, 0.35], 0.22, {
        name: say(['柱の上の球', 'Ball on the column', '기둥 위의 구']),
        as: ['gloss', '#1f5570'],
      }),
    ],
    mobile: { quality: 'medium', distance: 12.5 },
  };
}

/** Loud color, black shapes. */
export function festival(): SceneDraft {
  const ink: Finish = ['gloss', '#0f0f0f'];
  return {
    preset: 'product_turntable',
    display: { desktop: 'backdrop', mobile: 'backdrop' },
    camera: { fov: 28, distance: 7.9, height: 0.3, azimuth: 0 },
    lighting: { preset: 'studio', intensity: 1.05 },
    motion: still,
    background: { color: '#ffd21f' },
    stage: { shadow: 'none' },
    objects: [
      put('star', [0.2, 0.36, 0], 0.92, { turn: [0, -16, 8], as: ink, move: follow(1) }),
      put('ring', [-1.05, -0.75, 0.5], [0.42, 0.42, 2], {
        turn: [20, 30, 0],
        as: ['gloss', '#ffffff'],
        move: float(0.9, 1.2),
      }),
      put('plus', [1.22, -0.72, 0.3], 0.36, {
        turn: [10, -26, 14],
        as: ['gloss', '#ff4d2e'],
        move: float(1.1, 1.2),
      }),
      put('sphere', [1.2, 1.05, -0.4], 0.24, {
        as: ['gloss', '#ffffff'],
        move: float(0.8, 1.4),
      }),
    ],
    mobile: { quality: 'medium', distance: 8.8 },
  };
}
