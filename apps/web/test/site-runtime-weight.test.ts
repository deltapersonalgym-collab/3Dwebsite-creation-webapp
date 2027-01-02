import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadRuntimeBundle, type RuntimeManifest } from '../src/server/publish/runtime';
import { SCENE_PARTS, type ScenePart } from '../src/server/publish/scene-files';

let manifest: RuntimeManifest;
const scripts = new Map<string, string>();
const named = (start: string) =>
  [...scripts.keys()].find((f) => path.basename(f).startsWith(start))!;
/** A file and all that the browser has to load before it runs. */
function withImports(file: string, all = new Set<string>()): Set<string> {
  if (all.has(file)) return all;
  all.add(file);
  for (const [, to] of scripts.get(file)!.matchAll(/(?:from|import)\s*"(\.[^"]+)"/g))
    withImports(path.posix.join(path.posix.dirname(file), to!), all);
  return all;
}

beforeAll(async () => {
  const bundle = await loadRuntimeBundle(process.env.SITE_RUNTIME_DIR!);
  manifest = bundle.manifest;
  for (const { path: file } of bundle.manifest.files)
    if (file.endsWith('.js') && !file.startsWith('vendor/'))
      scripts.set(file, (await bundle.read(file)).toString());
});

// Every visitor of a page with 3D downloads these files
describe('scripts of the published pages', () => {
  it('leave the validator of the documents out', () => {
    for (const [file, text] of scripts) expect(text.includes('invalid_type'), file).toBe(false);
  });

  it('read model files only for scenes that have one', () => {
    const reads = (file: string) => scripts.get(file)!.includes('GLTFLoader');
    expect([...scripts.keys()].filter(reads)).toEqual([named('model-files-')]);
    for (const start of ['site-', 'engine-'])
      expect([...withImports(named(start))]).not.toContain(named('model-files-'));
  });

  // One that is missing here is found only after another one has arrived
  it('are named with all that they need, so that a page can ask for them at once', () => {
    const start: Record<ScenePart, string> = {
      engine: 'engine-',
      models: 'model-files-',
      catalog: 'catalog-',
      pictures: 'pictures-',
      still: 'placeholder-',
    };
    const first = withImports(manifest.script);
    expect([manifest.script, ...manifest.imports].sort()).toEqual([...first].sort());
    for (const part of SCENE_PARTS)
      expect([...manifest.parts[part]!].sort(), part).toEqual(
        [...withImports(named(start[part]))].filter((file) => !first.has(file)).sort(),
      );
    // Every file belongs to one of them: what is loaded on its own has a name of its own in SCENE_PARTS
    const known = new Set([...first, ...Object.values(manifest.parts).flat()]);
    expect([...scripts.keys()].filter((file) => !known.has(file))).toEqual([]);
  });

  it('stay below 280 KB for a scene with built-in objects', () => {
    const bytes = [...scripts]
      .filter(([file]) => file !== named('model-files-'))
      .reduce((sum, [, text]) => sum + gzipSync(text, { level: 9 }).length, 0);
    expect(bytes / 1024).toBeLessThan(280);
  });
});
