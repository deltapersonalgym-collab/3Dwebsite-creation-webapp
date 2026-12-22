import { z } from './zod';
import { AssetRef, Color, ElementId, Vec3 } from './primitives';

/**
 * Objects inside a 3D scene.
 *
 * A scene can hold one main model (`scene.model`, the original single-product workflow) and up to
 * twelve objects (`scene.objects`). Objects come from the built-in catalog, which needs no upload,
 * or from a GLB the organization uploaded. Only parameters are stored; no code and no geometry.
 *
 * Every field added here is optional on the document, so documents saved before 2026-12-22 stay
 * valid without a migration (DECISIONS T-81).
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

export const SceneMaterial = z.object({
  kind: z.enum(MATERIAL_KEYS),
  /** Omitted: the finish's own color (gold, copper, steel) or the catalog color of the object. */
  color: Color.optional(),
  /** 0 is polished, 1 is rough. Omitted: the finish's own value. */
  roughness: z.number().min(0).max(1).optional(),
});
export type SceneMaterial = z.infer<typeof SceneMaterial>;

const Degrees = z.number().min(-360).max(360);
const Factor = z.number().min(0.01).max(50);
/** Euler angles in degrees, applied in X, Y, Z order. */
export const Rotation3 = z.tuple([Degrees, Degrees, Degrees]);
export const Scale3 = z.tuple([Factor, Factor, Factor]);

export const ObjectTransform = z.object({
  position: Vec3,
  rotation: Rotation3,
  scale: Scale3,
});
export type ObjectTransform = z.infer<typeof ObjectTransform>;

/** How far something with moving parts is open: 0 is closed, 1 as far as it goes. */
const Opening = z.number().min(0).max(1);

/** Continuous motion of one object. The visitor's reduced-motion setting stops it. */
export const ObjectMotion = z.object({
  kind: z.enum(['float', 'spin', 'sway', 'follow']),
  /** 1 is the default tempo. */
  speed: z.number().min(0.1).max(5),
  /** 1 is the default distance or angle. */
  amount: z.number().min(0).max(3),
});
export type ObjectMotion = z.infer<typeof ObjectMotion>;

export const ModelAnimation = z.object({
  /** 再生するクリップ名。未指定なら最初のクリップ */
  clip: z.string().min(1).max(100).optional(),
  autoplay: z.boolean(),
});

export const ObjectSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('catalog'), key: z.enum(OBJECT_KEYS) }),
  z.object({
    kind: z.literal('model'),
    asset: AssetRef,
    animation: ModelAnimation.optional(),
  }),
]);
export type ObjectSource = z.infer<typeof ObjectSource>;

export const SceneObject = z.object({
  id: ElementId,
  /** Shown in the layer list only; visitors never see it. */
  name: z.string().max(60).optional(),
  source: ObjectSource,
  ...ObjectTransform.shape,
  /** Omitted: the catalog's own value. Ignored by objects without moving parts. */
  open: Opening.optional(),
  /** Omitted: the catalog finish, or the materials inside the GLB. */
  material: SceneMaterial.optional(),
  /** Picture for the object's image area. Ignored by objects without one. */
  image: AssetRef.optional(),
  motion: ObjectMotion.optional(),
  hidden: z.boolean().optional(),
});
export type SceneObject = z.infer<typeof SceneObject>;
export const MAX_SCENE_OBJECTS = 12;

/** Where the picture lands inside the view, as a share of the view size. Positive x is right, positive y is up. */
export const ViewShift = z.tuple([z.number().min(-60).max(60), z.number().min(-60).max(60)]);

/**
 * Where one object stands during a scroll step. `objectId` is the object's ID, or the scene's own ID
 * for the main model. Poses for objects that no longer exist are ignored.
 */
export const StepPose = z.object({
  objectId: ElementId,
  ...ObjectTransform.partial().shape,
  open: Opening.optional(),
});
export type StepPose = z.infer<typeof StepPose>;

/** Floor, shadow and backdrop. */
export const SceneStage = z.object({
  shadow: z.enum(['none', 'contact', 'cast']).optional(),
  floor: z.enum(['none', 'matte', 'mirror', 'grid']).optional(),
  /** flat: one color. spot: light falls behind the subject. horizon: floor and wall meet in a soft line. */
  backdrop: z.enum(['flat', 'spot', 'horizon']).optional(),
  /** Second color of the spot and horizon backdrops. Omitted: derived from the background color. */
  glow: Color.optional(),
  /** Height of the floor. Omitted: the lowest point of what stands in the scene. */
  level: z.number().min(-20).max(20).optional(),
});
export type SceneStage = z.infer<typeof SceneStage>;

/* ---- catalog ---------------------------------------------------------------------------------- */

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
