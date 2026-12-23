/**
 * What a scene shows before it has a model or objects: a neutral still life in the brand color. The
 * page marks it as an illustration.
 */
import type { Scene } from '@mirai/site-schema';
import { Group, Mesh, type Material, type Object3D } from 'three';
import { buildObject } from './catalog';
import { createMaterial, type Quality } from './materials';

type Triple = [number, number, number];

export function placeholder(preset: Scene['preset'], primary: string, quality: Quality): Object3D {
  const g = new Group();
  const brand = createMaterial({ kind: 'gloss', color: primary }, quality);
  const clay = createMaterial({ kind: 'matte', color: '#ecebe8' }, quality);
  const metal = createMaterial({ kind: 'steel' }, quality);
  const put = (
    key: Parameters<typeof buildObject>[0],
    material: Material,
    at: Triple,
    scale: number | Triple,
    turn: Triple = [0, 0, 0],
  ) => {
    const { root } = buildObject(key);
    root.traverse((o) => {
      if (o instanceof Mesh) o.material = material;
    });
    root.position.set(...at);
    root.scale.set(...(typeof scale === 'number' ? ([scale, scale, scale] as Triple) : scale));
    root.rotation.set(...turn);
    g.add(root);
  };
  if (preset === 'spatial_exhibit') {
    put('knot', brand, [0, 0, 0], 0.8);
  } else if (preset === 'scroll_explainer') {
    // Three rising steps and a goal: stands for a process without naming a product
    [0.32, 0.62, 0.92].forEach((h, i) =>
      put('box', i === 2 ? brand : clay, [(i - 1) * 0.62, -0.6 + h / 2, 0], [0.37, h / 1.5, 0.37]),
    );
    put('sphere', metal, [0.62, -0.6 + 0.92 + 0.19, 0], 0.19);
  } else {
    put('arch', clay, [-0.1, 0, -0.34], [0.86, 0.86, 0.6]);
    put('sphere', brand, [0.2, -0.33, 0.24], 0.46);
    put('cylinder', metal, [-0.52, -0.6, 0.36], [0.2, 0.24, 0.2]);
  }
  return g;
}
