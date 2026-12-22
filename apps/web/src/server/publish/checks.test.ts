import { createScene, createStarterDocument, type SceneObject } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import type { AssetVersion } from '../db/schema';
import { runPublishChecks, type AssetLookupEntry } from './checks';

const MODEL = '11111111-1111-4111-8111-111111111111';
const PICTURE = '22222222-2222-4222-8222-222222222222';
const entry = (id: string, kind: 'model' | 'image'): AssetLookupEntry => ({
  asset: { id, name: kind, kind, rights: 'owned', currentVersion: 1, deletedAt: null },
  versions: new Map([[1, {} as AssetVersion]]),
});
const files = new Map([
  [MODEL, entry(MODEL, 'model')],
  [PICTURE, entry(PICTURE, 'image')],
]);

function errorsWith(object: Partial<SceneObject> & Pick<SceneObject, 'source'>) {
  const doc = createStarterDocument({ name: 'Test' });
  const scene = createScene('product_turntable', 'Test');
  scene.objects = [
    { id: 'obj_test000001', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], ...object },
  ];
  doc.pages[0]!.scene = scene;
  return runPublishChecks(doc, (id) => files.get(id))
    .filter((c) => c.level === 'error')
    .map((c) => c.code);
}

describe('files in the 3D before publishing', () => {
  it('accepts an own 3D model that was placed in the scene, and a picture on an object', () => {
    expect(errorsWith({ source: { kind: 'model', asset: { assetId: MODEL } } })).toEqual([]);
    expect(
      errorsWith({ source: { kind: 'catalog', key: 'phone' }, image: { assetId: PICTURE } }),
    ).toEqual([]);
  });

  it('names a file of the wrong kind', () => {
    expect(errorsWith({ source: { kind: 'model', asset: { assetId: PICTURE } } })).toEqual([
      'asset_kind',
    ]);
    expect(
      errorsWith({ source: { kind: 'catalog', key: 'phone' }, image: { assetId: MODEL } }),
    ).toEqual(['asset_kind']);
  });
});
