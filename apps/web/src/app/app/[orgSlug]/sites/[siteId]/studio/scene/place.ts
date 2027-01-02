import { OBJECT_CATALOG, type ObjectKey, type Scene, type SceneObject } from '@mirai/site-schema';
import type { SceneEngine } from '@/site-renderer/scene/engine';
import type { Device } from '../model';
import { cameraAt, stepsOf, transformAt, type CameraView } from '../scene-ops';

type V3 = [number, number, number];

/** What the camera shows once the scene stands still. */
export interface Picture extends CameraView {
  target: V3;
  /** Upright angle of the view, in degrees. */
  fov: number;
  /** Width by height. */
  aspect: number;
}

/** The room that something takes: its middle and half of its size. */
export interface Room {
  at: V3;
  half: V3;
}

const RAD = Math.PI / 180;

export function pictureOf(
  engine: SceneEngine,
  scene: Scene,
  device: Device,
  step: number,
): Picture {
  const { camera, node } = engine.internals();
  const [x = 0, y = node(scene.id)?.position.y ?? 0, z = 0] =
    stepsOf(scene)[step]?.camera.target ?? [];
  return {
    ...cameraAt(scene, device, step),
    // With what the layout of the page adds to it
    shift: engine.view().shift,
    target: [x, y, z],
    fov: camera.fov,
    aspect: camera.aspect,
  };
}

/**
 * Half of the width and height before scaling, of everything that does not just fit between -1 and 1.
 * What stands on the floor has its origin at the bottom.
 */
const EXTENT: Partial<Record<ObjectKey, [wide: number, high: number]>> = {
  laptop: [1.4, 1],
  browser: [1.2, 1],
  wave: [1.2, 1],
  plinth: [1.1, 0.17],
  plinth_box: [1.1, 0.21],
  steps_round: [1.7, 0.24],
  panel: [0.95, 1.25],
  curtain: [2.2, 1.5],
};

export function roomOf(o: Pick<SceneObject, 'source' | 'position' | 'scale'>): Room {
  const key = o.source.kind === 'catalog' ? o.source.key : null;
  const [wide, high] = (key && EXTENT[key]) || [1, 1];
  const [x, y, z] = o.position;
  const [w, h, d] = o.scale;
  const half = high * h;
  const stands = key && OBJECT_CATALOG[key].grounded;
  return { at: [x, stands ? y + half : y, z], half: [wide * w, half, wide * d] };
}

/** The rooms of everything that shows at a step. */
export const roomsAt = (scene: Scene, step: number): Room[] =>
  [
    ...(scene.model ? [{ id: scene.id, source: { kind: 'model' as const } }] : []),
    ...(scene.objects ?? []).filter((o) => !o.hidden),
  ].map((o) => roomOf({ ...o, ...transformAt(scene, o.id, step)! } as SceneObject));

/** How much two spans of a line share. */
const shared = (a: number, halfA: number, b: number, halfB: number) =>
  Math.max(0, Math.min(a + halfA, b + halfB) - Math.max(a - halfA, b - halfB));

/** The part of a span that lies beyond the middle, seen from the side that something moved to. */
const beyond = (at: number, half: number, moved: number) =>
  Math.abs(moved) > 0.1 ? shared(at * Math.sign(moved), half, -10, 10) / (2 * half) : 0;

const SIZES = [1, 0.8, 0.65, 0.5];

/**
 * Where something new can be seen, and how much smaller it has to be for that: at its usual place if
 * that is in the picture, otherwise at the nearest one that is, beside what is there or in front of
 * it. Not under the text, which nobody can reach through.
 */
export function placeInView(
  picture: Picture,
  others: Room[],
  half: V3,
  usual: V3,
): { at: V3; size: number } {
  const { distance, target, aspect } = picture;
  const [az, el] = [picture.azimuth * RAD, picture.elevation * RAD];
  const across = [Math.cos(az), 0, -Math.sin(az)] as const;
  const toward = [Math.sin(az), 0, Math.cos(az)] as const;
  const up = Math.tan((picture.fov / 2) * RAD);
  const [moved, raised] = picture.shift.map((v) => v / 50) as [number, number];

  /** Its frame in the picture, whose edges are at -1 and 1. */
  const seen = ({ at, half: [w, h, d] }: Room) => {
    const [x, y, z] = at.map((v, i) => v - target[i]!) as V3;
    const side = x * across[0] + z * across[2];
    const front = x * toward[0] + z * toward[2];
    const away = distance - front * Math.cos(el) - y * Math.sin(el);
    const scale = 1 / (Math.max(away, 0.01) * up);
    const wide = Math.max(w, d);
    return {
      away,
      x: (side * scale) / aspect + moved,
      y: (y * Math.cos(el) - front * Math.sin(el)) * scale + raised,
      w: (wide * scale) / aspect,
      h: (h * Math.cos(el) + wide * Math.sin(Math.abs(el))) * scale,
    };
  };
  const taken = others.map((room) => ({ room, frame: seen(room) }));

  /** What speaks against a place. */
  const against = (room: Room) => {
    const me = seen(room);
    const outside =
      Math.max(0, Math.abs(me.x) + me.w - 0.96) + Math.max(0, Math.abs(me.y) + me.h - 0.96);
    let [behind, before, inside] = [0, 0, 0];
    for (const { room: it, frame } of taken) {
      const both = shared(me.x, me.w, frame.x, frame.w) * shared(me.y, me.h, frame.y, frame.h);
      // Of the one that is hidden
      if (me.away > frame.away) behind += both / (4 * me.w * me.h);
      else before += both / (4 * frame.w * frame.h);
      const meets = (i: number) =>
        Math.abs(room.at[i]! - it.at[i]!) < 0.8 * (room.half[i]! + it.half[i]!);
      if (meets(0) && meets(1) && meets(2)) inside++;
    }
    const text = Math.max(beyond(me.x, me.w, moved), beyond(me.y, me.h, raised));
    return { away: me.away, outside, behind, before, inside, text };
  };

  const first = against({ at: usual, half });
  if (!first.outside && first.behind < 0.5) return { at: usual, size: 1 };
  let best = { at: usual, size: 1 };
  let least = Infinity;
  for (const size of SIZES)
    for (let front = -1; front <= 3; front += 0.2)
      for (let side = -3; side <= 3; side += 0.1) {
        const at: V3 = [
          target[0] + side * across[0] + front * toward[0],
          usual[1],
          target[2] + side * across[2] + front * toward[2],
        ];
        const c = against({ at, half: half.map((v) => v * size) as V3 });
        // Something close to the camera looks larger than everything else
        if (c.away < 0.6 * distance) continue;
        const cost =
          20 * c.outside +
          3 * c.behind +
          6 * c.text +
          2 * c.inside +
          2 * c.before +
          1.2 * (1 - size) +
          0.15 * Math.hypot(at[0] - usual[0], at[2] - usual[2]);
        if (cost < least) [least, best] = [cost, { at, size }];
      }
  return best;
}
