import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadRuntimeBundle } from '../src/server/publish/runtime';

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

  it('stay below 280 KB for a scene with built-in objects', () => {
    const bytes = [...scripts]
      .filter(([file]) => file !== named('model-files-'))
      .reduce((sum, [, text]) => sum + gzipSync(text, { level: 9 }).length, 0);
    expect(bytes / 1024).toBeLessThan(280);
  });
});
