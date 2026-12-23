import { catalogOf, OBJECT_CATALOG, type Scene, type SceneObject } from '@mirai/site-schema';
import { Mesh, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { buildObject } from '@/site-renderer/scene/catalog';
import { composeShifts } from '@/site-renderer/scene/compose';
import { buildTemplate, TEMPLATE_KEYS } from '@/templates';
import type { Device } from '../model';
import { cameraAt, stepsOf } from '../scene-ops';
import { placeInView, roomOf, roomsAt, type Picture } from './place';

const RAD = Math.PI / 180;
const view = (more: Partial<Picture> = {}): Picture => ({
  azimuth: 0,
  elevation: 0,
  distance: 8,
  shift: [0, 0],
  target: [0, 0, 0],
  fov: 30,
  aspect: 1.6,
  ...more,
});
const HALF: [number, number, number] = [0.5, 0.5, 0.5];

/** The picture of a template, as the engine composes it for a computer or a phone. */
function pictureOf(key: (typeof TEMPLATE_KEYS)[number], device: Device) {
  const [page] = buildTemplate(key, { name: 'NEBEL' }).pages;
  const scene = page!.scene!;
  const shifts = composeShifts(scene, page!.sections);
  const own = cameraAt(scene, device, 0);
  const auto = device === 'mobile' ? shifts.narrow : shifts.wide[0]!;
  const aspect = device === 'mobile' ? 390 / 844 : 1440 / 900;
  const widen = Math.max(1, 0.82 / aspect);
  const [x = 0, y = 0, z = 0] = stepsOf(scene)[0]?.camera.target ?? [];
  const picture: Picture = {
    ...own,
    shift: [auto[0] + own.shift[0], auto[1] + own.shift[1]],
    target: [x, y, z],
    fov: (2 * Math.atan(Math.tan((scene.camera.fov * RAD) / 2) * widen)) / RAD,
    aspect,
  };
  return { scene, picture };
}

/** The camera of three.js for it. */
function cameraOf({ azimuth, elevation, distance, target, shift, fov, aspect }: Picture) {
  const camera = new PerspectiveCamera(fov, aspect, 0.05, 100);
  const [az, el] = [azimuth * RAD, elevation * RAD];
  camera.position
    .set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az))
    .multiplyScalar(distance)
    .add(new Vector3(...target));
  camera.lookAt(...target);
  const [w, h] = [1000 * aspect, 1000];
  camera.setViewOffset(w, h, (-shift[0] / 100) * w, (shift[1] / 100) * h, w, h);
  camera.updateMatrixWorld();
  return camera;
}

/** The points of the surface of every object in the catalog. */
const points = new Map<string, Vector3[]>();
function pointsOf(key: keyof typeof OBJECT_CATALOG): Vector3[] {
  const found = points.get(key) ?? [];
  if (found.length) return found;
  const { root } = buildObject(key);
  root.updateMatrixWorld(true);
  root.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i += 3)
      found.push(new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld));
  });
  points.set(key, found);
  return found;
}

/** How far the real object reaches in the picture, whose edges are at -1 and 1. */
function reach(object: SceneObject, picture: Picture) {
  const at = new Vector3(...object.position);
  const camera = cameraOf(picture);
  const p = new Vector3();
  let most = 0;
  for (const point of pointsOf((object.source as { key: 'box' }).key)) {
    p.copy(point).multiplyScalar(object.scale[0]).add(at).project(camera);
    most = Math.max(most, Math.abs(p.x), Math.abs(p.y));
  }
  return most;
}

/** What the studio does with a new object. */
function added(scene: Scene, picture: Picture, key: keyof typeof OBJECT_CATALOG) {
  const { scale, grounded } = OBJECT_CATALOG[key];
  const usual: SceneObject = {
    id: 'new',
    source: { kind: 'catalog', key },
    position: [1.3, grounded ? -1 : 0, 0.4],
    rotation: [0, 0, 0],
    scale: [scale, scale, scale],
  };
  const { at, half } = roomOf(usual);
  const place = placeInView(picture, roomsAt(scene, 0), half, at);
  const size = scale * place.size;
  return {
    usual,
    object: {
      ...usual,
      position: [place.at[0], usual.position[1], place.at[2]] as SceneObject['position'],
      scale: [size, size, size] as SceneObject['scale'],
    },
  };
}

describe('the place of a new object', () => {
  it('is the usual one as long as it can be seen there', () => {
    const usual: [number, number, number] = [1.3, 0, 0.4];
    expect(placeInView(view(), [], HALF, usual)).toEqual({ at: usual, size: 1 });
    // Something at its side does not matter, something in front of it does
    const beside = { at: [-1, 0, 0] as [number, number, number], half: HALF };
    expect(placeInView(view(), [beside], HALF, usual)).toEqual({ at: usual, size: 1 });
    const before = { at: [1.2, 0, 2] as [number, number, number], half: HALF };
    expect(placeInView(view(), [before], HALF, usual).at).not.toEqual(usual);
  });

  it('is on the side that the text leaves free', () => {
    const left = placeInView(view({ shift: [-23, 0] }), [], HALF, [-3, 0, 0]);
    expect(left.at[0]).toBeLessThan(0.6);
    const right = placeInView(view({ shift: [23, 0] }), [], HALF, [3, 0, 0]);
    expect(right.at[0]).toBeGreaterThan(-0.6);
    expect(left.at[0]).toBeCloseTo(-right.at[0], 1);
  });

  it('is in the picture of every template, on a computer and on a phone', () => {
    const out: string[] = [];
    let before = 0;
    for (const template of TEMPLATE_KEYS)
      for (const device of ['desktop', 'mobile'] as const) {
        const { scene, picture } = pictureOf(template, device);
        for (const { key } of [...catalogOf('shape'), ...catalogOf('mockup')]) {
          const { usual, object } = added(scene, picture, key);
          if (reach(usual, picture) > 1) before++;
          const now = reach(object, picture);
          if (now > 1) out.push(`${key} in ${template} (${device}): ${now.toFixed(2)}`);
        }
      }
    expect(out).toEqual([]);
    // Most of them used to be cut off or out of sight
    expect(before).toBeGreaterThan(200);
  });
});
