import { z } from './zod';
import { MATERIAL_KEYS, OBJECT_KEYS } from './catalog';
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
