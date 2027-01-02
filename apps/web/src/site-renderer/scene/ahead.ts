import type { EngineSettings } from './engine';
import { assetKey } from './assets';

/** Models that are on their way, by address. Whoever takes one removes it: they are large. */
export type EarlyModels = Map<string, Promise<ArrayBuffer>>;

let asked = false;

/**
 * Asks for everything that the 3D of a published page needs, at once. A browser learns what a script needs only after
 * it has read the script, and the engine asks for a model only once it runs: found one after the other, the files cost
 * eight ways to the server and back. The build knows their names, and the page has them on its script
 * (server/publish/scene-files.ts). In the app the bundler loads together what belongs together.
 *
 * They are scripts and not `modulepreload` links: a file that such a link did not get stays lost in Safari, also after
 * the page has been loaded again. `import()` shares them, so nothing is loaded or run twice.
 *
 * Returns the models for the engine. A link that preloads them would leave that to the browser, but Safari loads such a
 * file a second time when three.js asks for it.
 */
export function askAhead({
  scene,
  modelUrl,
  assets,
}: Pick<EngineSettings, 'scene' | 'modelUrl' | 'assets'>): EarlyModels {
  const early: EarlyModels = new Map();
  const names = document.querySelector<HTMLElement>('script[data-scene-files]')?.dataset.sceneFiles;
  if (!names || asked) return early;
  asked = true;
  for (const src of names.split(' '))
    document.head.append(
      Object.assign(document.createElement('script'), {
        type: 'module',
        src,
        fetchPriority: 'high',
      }),
    );
  const models = (scene.objects ?? []).map(
    (o) => o.source.kind === 'model' && assets?.[assetKey(o.source.asset)],
  );
  for (const href of new Set([modelUrl, ...models])) {
    if (!href) continue;
    // A model is of no use before the scripts
    const file = fetch(href, { credentials: 'same-origin', priority: 'low' }).then((r) => {
      if (!r.ok) throw new Error(`${r.status}`);
      return r.arrayBuffer();
    });
    // The loader asks again then (model-files.ts). There may be none any more
    file.catch(() => {});
    early.set(href, file);
  }
  return early;
}
