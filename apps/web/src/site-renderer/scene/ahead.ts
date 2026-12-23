import type { EngineSettings } from './engine';
import { assetKey } from './assets';

let asked = false;

/**
 * Asks for everything that the 3D of a published page needs, at once. A browser learns what a script needs only after
 * it has read the script, and the engine asks for a model only once it runs: found one after the other, the files cost
 * eight ways to the server and back. The build knows their names, and the page has them on its script
 * (server/publish/scene-files.ts). In the app the bundler loads together what belongs together.
 */
export function askAhead({
  scene,
  modelUrl,
  assets,
}: Pick<EngineSettings, 'scene' | 'modelUrl' | 'assets'>) {
  const names = document.querySelector<HTMLElement>('script[data-scene-files]')?.dataset.sceneFiles;
  if (!names || asked) return;
  asked = true;
  const ask = (link: Partial<HTMLLinkElement>) =>
    document.head.append(Object.assign(document.createElement('link'), link));
  for (const href of names.split(' ')) ask({ rel: 'modulepreload', href });
  const models = (scene.objects ?? []).map(
    (o) => o.source.kind === 'model' && assets?.[assetKey(o.source.asset)],
  );
  // The way the loader of three.js asks, so that the browser hands it this answer. A model is of no use before the scripts
  for (const href of new Set([modelUrl, ...models]))
    if (href)
      ask({ rel: 'preload', as: 'fetch', crossOrigin: 'anonymous', fetchPriority: 'low', href });
}
