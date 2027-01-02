import type { AssetRef, Scene } from '@mirai/site-schema';

/** Key under which a scene's delivery URLs are handed to the engine. */
export const assetKey = (ref: AssetRef): string =>
  ref.version ? `${ref.assetId}@${ref.version}` : ref.assetId;

/** Every asset the objects of a scene name (the main model and the still image travel separately). */
export function objectAssets(scene: Scene): AssetRef[] {
  return (scene.objects ?? []).flatMap((o) => [
    ...(o.source.kind === 'model' ? [o.source.asset] : []),
    ...(o.image ? [o.image] : []),
  ]);
}
