import { OBJECT_CATALOG, type Scene } from '@mirai/site-schema';

/** Parts of the 3D that are loaded on their own (scripts/build-site-runtime.mjs) */
export const SCENE_PARTS = ['engine', 'models', 'catalog', 'pictures', 'still'] as const;
export type ScenePart = (typeof SCENE_PARTS)[number];

/** What the engine will load for a scene: syncMain, placeObject, syncPicture and syncPlinth in scene/engine.ts */
export function partsOf(scene: Scene): ScenePart[] {
  const objects = scene.objects ?? [];
  const built = objects.flatMap((o) =>
    o.source.kind === 'catalog' ? [{ entry: OBJECT_CATALOG[o.source.key], image: o.image }] : [],
  );
  // Without a model and without objects the scene shows a still life
  const still = !scene.model && objects.every((o) => o.hidden);
  const plinth = scene.preset === 'spatial_exhibit' && (!!scene.model || still);
  const needed: Record<ScenePart, boolean> = {
    engine: true,
    models: !!scene.model || objects.some((o) => o.source.kind === 'model'),
    catalog: plinth || built.length > 0,
    pictures: built.some((b) => b.entry.imageAspect && !b.image),
    still,
  };
  return SCENE_PARTS.filter((part) => needed[part]);
}

/** The files of these parts, each of them once, in the order in which they are of use */
export const filesOf = (scene: Scene, parts: Partial<Record<ScenePart, string[]>>): string[] => [
  ...new Set(partsOf(scene).flatMap((part) => parts[part] ?? [])),
];
