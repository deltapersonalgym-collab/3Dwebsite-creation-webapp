/**
 * The picture that the front page shows on its objects until a visitor chooses one: a set of solids,
 * built and lit with what the product brings along. It has to work upright on a phone and lying on a
 * laptop, so the arrangement goes on beyond the middle on every side.
 */
import type { MaterialKey, ObjectKey, Scene, SceneObject } from '@mirai/site-schema';

type Triple = [number, number, number];
let n = 0;
const solid = (
  key: ObjectKey,
  position: Triple,
  scale: number | Triple,
  [kind, color]: [MaterialKey, string],
  rotation: Triple = [0, 0, 0],
): SceneObject => ({
  id: `obj_sample${String(++n).padStart(4, '0')}`,
  source: { kind: 'catalog', key },
  position,
  rotation,
  scale: typeof scale === 'number' ? [scale, scale, scale] : scale,
  material: { kind, color },
});

export const SAMPLE: Scene = {
  id: 'scn_sample000001',
  preset: 'product_turntable',
  alt: '',
  display: { desktop: 'banner', mobile: 'banner' },
  camera: { fov: 22, distance: 12, height: 6.4, azimuth: -24, target: [-0.22, -0.2, 0.2] },
  lighting: { preset: 'daylight', intensity: 1.05, angle: 20 },
  motion: { autoRotate: false, rotateSpeed: 0, scrollLinked: false },
  background: { color: '#86b4dc' },
  stage: { shadow: 'cast', floor: 'none', backdrop: 'horizon', glow: '#a5cbea', level: -1 },
  objects: [
    solid('arch', [0.1, 0.05, -0.7], [1.05, 1.05, 1.1], ['satin', '#e4472b']),
    solid('stairs', [-0.15, -0.55, 0.95], [0.62, 0.45, 0.62], ['matte', '#f6ecd9'], [0, 90, 0]),
    solid('sphere', [0.12, -0.5, -0.1], 0.5, ['gloss', '#f4bd3a']),
    solid('cylinder', [1.55, -0.45, 0.15], [0.42, 0.55, 0.42], ['satin', '#1e5a45']),
    solid('sphere', [1.55, 0.42, 0.15], 0.32, ['gloss', '#f6ecd9']),
    solid('cone', [-1.55, -0.32, -0.15], [0.56, 0.68, 0.56], ['satin', '#f0a3b1']),
    solid('torus', [0.95, -0.82, 1.35], 0.42, ['gloss', '#e4472b'], [90, 0, 0]),
    solid('box', [-1.75, -0.68, 1.15], 0.32, ['satin', '#1e5a45'], [0, 28, 0]),
    solid('capsule', [2.35, -0.76, 1.1], 0.36, ['gloss', '#f4bd3a'], [90, 40, 0]),
    solid('cylinder', [-2.55, -0.3, -1.5], [0.5, 0.7, 0.5], ['matte', '#f6ecd9']),
    solid('box', [2.5, -0.1, -1.5], [0.5, 0.9, 0.5], ['satin', '#f0a3b1'], [0, 18, 0]),
    solid('sphere', [-0.95, -0.78, 1.95], 0.22, ['gloss', '#1d1d1f']),
  ],
};
