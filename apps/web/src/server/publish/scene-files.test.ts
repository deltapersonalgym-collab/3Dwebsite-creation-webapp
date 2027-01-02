import { createScene, type Scene, type SceneObject } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { filesOf, partsOf } from './scene-files';

const ASSET = { assetId: '11111111-1111-4111-8111-111111111111' };
const built = (key: string, more: Partial<SceneObject> = {}) =>
  ({ id: `obj_${key}`, name: key, source: { kind: 'catalog', key }, ...more }) as SceneObject;
const own = (more: Partial<SceneObject> = {}) =>
  ({ id: 'obj_own', name: 'own', source: { kind: 'model', asset: ASSET }, ...more }) as SceneObject;
const scene = (preset: Scene['preset'], more: Partial<Scene>): Scene => ({
  ...createScene(preset, '3D'),
  model: undefined,
  objects: undefined,
  ...more,
});

describe('the files that the 3D of a page needs', () => {
  it.each<[string, Scene, string[]]>([
    [
      'a model',
      scene('product_turntable', { model: { asset: ASSET } as Scene['model'] }),
      ['engine', 'models'],
    ],
    [
      'a model in a room stands on a plinth',
      scene('spatial_exhibit', { model: { asset: ASSET } as Scene['model'] }),
      ['engine', 'models', 'catalog'],
    ],
    [
      'built-in objects',
      scene('product_turntable', { objects: [built('ring')] }),
      ['engine', 'catalog'],
    ],
    [
      'objects made from own files',
      scene('scroll_explainer', { objects: [own()] }),
      ['engine', 'models'],
    ],
    [
      'a screen shows a picture of its own until there is one',
      scene('product_turntable', { objects: [built('laptop')] }),
      ['engine', 'catalog', 'pictures'],
    ],
    [
      'a screen with a picture',
      scene('product_turntable', { objects: [built('laptop', { image: ASSET })] }),
      ['engine', 'catalog'],
    ],
    ['nothing: a still life', scene('product_turntable', {}), ['engine', 'still']],
    [
      'nothing in a room: a still life on a plinth',
      scene('spatial_exhibit', {}),
      ['engine', 'catalog', 'still'],
    ],
    [
      'only hidden objects, which the engine prepares all the same',
      scene('product_turntable', { objects: [built('ring', { hidden: true })] }),
      ['engine', 'catalog', 'still'],
    ],
  ])('%s', (_, given, parts) => expect(partsOf(given)).toEqual(parts));

  it('each file once, the engine first', () => {
    const parts = { engine: ['e', 'three'], catalog: ['c', 'three'], pictures: ['p', 'three'] };
    const screen = scene('product_turntable', { objects: [built('laptop')] });
    expect(filesOf(screen, parts)).toEqual(['e', 'three', 'c', 'p']);
    // Files of a build that does not name them
    expect(filesOf(screen, {})).toEqual([]);
  });
});
