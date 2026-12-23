import type { SceneMaterial, SceneObject } from './scene-objects';

/**
 * The built-in objects and finishes, as plain data. Published pages read it, so nothing in this file may
 * lead to the validator: it weighs more than all of the 3D code of a page.
 */

/** Plain solids. Generated in code at view time. */
export const SHAPE_KEYS = [
  'voxigon',
  'sphere',
  'box',
  'cylinder',
  'capsule',
  'cone',
  'torus',
  'ring',
  'disc',
  'gem',
  'knot',
  'arch',
  'stairs',
  'wave',
  'star',
  'heart',
  'plus',
] as const;
/** Objects with an area that takes a picture (screen, label, print). */
export const MOCKUP_KEYS = [
  'phone',
  'tablet',
  'laptop',
  'browser',
  'card',
  'frame',
  'poster',
  'package',
  'bottle',
  'can',
  'book',
] as const;
/** Things a product stands on or in front of. */
export const PROP_KEYS = ['plinth', 'plinth_box', 'steps_round', 'panel', 'curtain'] as const;

export const OBJECT_KEYS = [...SHAPE_KEYS, ...MOCKUP_KEYS, ...PROP_KEYS] as const;
export type ObjectKey = (typeof OBJECT_KEYS)[number];
export type MockupKey = (typeof MOCKUP_KEYS)[number];

export const MATERIAL_KEYS = [
  'matte',
  'satin',
  'gloss',
  'ceramic',
  'rubber',
  'fabric',
  'steel',
  'chrome',
  'gold',
  'copper',
  'glass',
  'frosted',
  'obsidian',
  'glow',
] as const;
export type MaterialKey = (typeof MATERIAL_KEYS)[number];

export type ObjectCategory = 'shape' | 'mockup' | 'prop';
export interface CatalogEntry {
  key: ObjectKey;
  category: ObjectCategory;
  material: SceneMaterial;
  /** Width / height of the picture area. Absent when the object takes no picture. */
  imageAspect?: number;
  /** Placed at this scale when added, so that it reads well next to a subject of radius 1. */
  scale: number;
  /** How far it is open unless the document says otherwise. Absent when nothing on it moves. */
  opens?: number;
  /** Stands on the floor when added (y of its base = -1) instead of floating at the center. */
  grounded?: boolean;
}

const shape = (key: ObjectKey, kind: MaterialKey, color?: string, scale = 1): CatalogEntry => ({
  key,
  category: 'shape',
  material: color ? { kind, color } : { kind },
  scale,
});
const mockup = (
  key: ObjectKey,
  imageAspect: number,
  kind: MaterialKey,
  color: string,
  scale = 1,
): CatalogEntry => ({ key, category: 'mockup', material: { kind, color }, imageAspect, scale });
const prop = (key: ObjectKey, kind: MaterialKey, color: string): CatalogEntry => ({
  key,
  category: 'prop',
  material: { kind, color },
  scale: 1,
  grounded: true,
});

export const OBJECT_CATALOG: Record<ObjectKey, CatalogEntry> = {
  voxigon: { ...shape('voxigon', 'obsidian'), opens: 0 },
  sphere: shape('sphere', 'gloss', '#e8e8e8', 0.7),
  box: shape('box', 'satin', '#d8d8d8', 0.7),
  cylinder: shape('cylinder', 'satin', '#d8d8d8', 0.7),
  capsule: shape('capsule', 'ceramic', '#f2f2f0', 0.7),
  cone: shape('cone', 'matte', '#d8d8d8', 0.7),
  torus: shape('torus', 'gloss', '#e8e8e8', 0.7),
  ring: shape('ring', 'chrome', undefined, 0.9),
  disc: shape('disc', 'gold', undefined, 0.6),
  gem: shape('gem', 'glass', undefined, 0.7),
  knot: shape('knot', 'gloss', '#e8e8e8', 0.7),
  arch: shape('arch', 'matte', '#e4e0da', 0.9),
  stairs: shape('stairs', 'matte', '#e4e0da', 0.9),
  wave: shape('wave', 'satin', '#e8e8e8', 1),
  star: shape('star', 'gold', undefined, 0.6),
  heart: shape('heart', 'gloss', '#e5484d', 0.6),
  plus: shape('plus', 'satin', '#e8e8e8', 0.6),
  phone: mockup('phone', 9 / 19.5, 'satin', '#1b1b1d', 1),
  tablet: mockup('tablet', 3 / 4, 'satin', '#1b1b1d', 1),
  laptop: { ...mockup('laptop', 16 / 10, 'satin', '#b9babd', 1), opens: 1 },
  browser: mockup('browser', 16 / 10, 'satin', '#f4f4f5', 1),
  card: mockup('card', 1.586, 'satin', '#f2f2f2', 0.8),
  frame: mockup('frame', 4 / 5, 'matte', '#2a2420', 1),
  poster: mockup('poster', 1 / Math.SQRT2, 'matte', '#ffffff', 1),
  package: mockup('package', 3 / 4, 'matte', '#f4f2ee', 0.8),
  bottle: mockup('bottle', 1, 'glass', '#dfe7e4', 0.9),
  can: mockup('can', 1.97, 'steel', '#e6e6e8', 0.8),
  book: mockup('book', 2 / 3, 'matte', '#20242b', 0.8),
  plinth: prop('plinth', 'matte', '#eceae6'),
  plinth_box: prop('plinth_box', 'matte', '#eceae6'),
  steps_round: prop('steps_round', 'matte', '#eceae6'),
  panel: prop('panel', 'matte', '#eceae6'),
  curtain: prop('curtain', 'fabric', '#d9d4cc'),
};

/** How far an object is open by itself. A step of a story can say otherwise. */
export const openingOf = (o: Pick<SceneObject, 'source' | 'open'>): number =>
  o.open ?? (o.source.kind === 'catalog' ? OBJECT_CATALOG[o.source.key].opens : undefined) ?? 0;

export function catalogOf(category: ObjectCategory): CatalogEntry[] {
  return OBJECT_KEYS.map((k) => OBJECT_CATALOG[k]).filter((e) => e.category === category);
}
