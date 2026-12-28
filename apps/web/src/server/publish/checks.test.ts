import {
  createExtensionBlockSection,
  createScene,
  createSection,
  createStarterDocument,
  type Cta,
  type SceneObject,
  type Section,
} from '@mirai/site-schema';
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

describe('links that still lead to an example', () => {
  const PLACEHOLDER = 'link_placeholder';
  const url = (href: string): Cta['action'] => ({ type: 'url', href });
  const email = (address: string): Cta['action'] => ({ type: 'email', address });
  const tel = (number: string): Cta['action'] => ({ type: 'tel', number });
  const cta = (primary: Cta, secondary?: Cta) => {
    const section = createSection('cta');
    return { ...section, props: { ...section.props, primary, secondary } } as Section;
  };
  /** A page with these sections. Nothing else on it leads anywhere. */
  const site = (...sections: Section[]) => {
    const doc = createStarterDocument({ name: 'Test' });
    doc.pages = [{ ...doc.pages[0]!, title: 'ホーム', sections }];
    return doc;
  };
  const found = (doc: ReturnType<typeof site>) =>
    runPublishChecks(doc, () => undefined).filter((c) => c.code === PLACEHOLDER);
  const reported = (action: Cta['action']) =>
    found(site(cta({ label: 'Go', action }))).length === 1;

  it('are named with their place, and do not hold up publishing', () => {
    const mail = email('info@example.com');
    const block = createExtensionBlockSection({ extensionId: 'a.b', blockId: 'c', name: 'Kiln' });
    if (block.type === 'extension_block')
      block.props.fallback = {
        text: 'x',
        link: { label: '電話する', action: tel('03-0000-0000') },
      };
    const doc = site(
      cta(
        { label: 'お問い合わせ', action: mail },
        { label: '地図', action: url('https://example.jp/map') },
      ),
      block,
    );
    doc.pages[0]!.scene = {
      ...createScene('spatial_exhibit', 'Test'),
      hotspots: [{ id: 'itm_spot0001', label: '入口', position: [0, 0, 0], target: mail }],
    };
    const [first, second] = doc.pages[0]!.sections;
    expect(found(doc).map((c) => [c.level, c.sectionId, c.data])).toEqual([
      ['warning', undefined, { page: 'ホーム', label: '入口', value: 'info@example.com' }],
      ['warning', first!.id, { page: 'ホーム', label: 'お問い合わせ', value: 'info@example.com' }],
      ['warning', first!.id, { page: 'ホーム', label: '地図', value: 'https://example.jp/map' }],
      ['warning', second!.id, { page: 'ホーム', label: '電話する', value: '03-0000-0000' }],
    ]);
    expect(found(doc)[1]!.message).toBe(
      '「ホーム」の「お問い合わせ」のリンク先が、見本（info@example.com）のままです。実際のURL・メールアドレス・電話番号に変えてください',
    );
  });

  it.each([
    url('https://www.example.com/'),
    url('http://EXAMPLE.org'),
    url('https://shop.example.co.jp/item?id=1'),
    url('https://example.co.kr'),
    url('https://mein-shop.example'),
    email('sales@example.co.jp'),
    email('info@mail.example.net'),
    tel('000-0000-0000'),
    tel('0120-000-000'),
    tel('+81 (3) 0000-0000'),
    tel('090-1234-5678'),
  ])('are recognized: %o', (action) => expect(reported(action)).toBe(true));

  it.each([
    url('https://examples.com'),
    url('https://my-example.com'),
    url('https://example.kiln.co.jp'),
    url('https://kiln.jp/example.com'),
    url('https://kiln.jp/?from=info@example.com'),
    email('example@kiln.jp'),
    email('info@counterexample.com'),
    tel('03-6555-1200'),
    tel('1588-0000'),
    tel('0120-300-000'),
  ])('are not confused with real ones: %o', (action) => expect(reported(action)).toBe(false));
});
