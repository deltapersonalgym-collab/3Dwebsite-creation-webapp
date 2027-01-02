import { describe, expect, it } from 'vitest';
import {
  applyOps,
  collectAssetRefs,
  createScene,
  createSection,
  createStarterDocument,
  MAX_SCENE_OBJECTS,
  newId,
  OBJECT_CATALOG,
  OBJECT_KEYS,
  openingOf,
  SECTION_VARIANTS,
  SiteDocument,
  validateDocument,
  type Scene,
  type SceneObject,
  type SectionStyle,
} from './index';

const object = (over: Partial<SceneObject> = {}): SceneObject => ({
  id: newId('object'),
  source: { kind: 'catalog', key: 'sphere' },
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  ...over,
});
function withScene(over: Partial<Scene> = {}) {
  const doc = createStarterDocument({ name: 'Test' });
  doc.pages[0]!.scene = { ...createScene('product_turntable', 'Test'), ...over };
  return doc;
}
const ok = (doc: SiteDocument) => validateDocument(doc).ok;

describe('scene objects', () => {
  it('describes every catalog key once and stores each of them', () => {
    expect(Object.keys(OBJECT_CATALOG).sort()).toEqual([...OBJECT_KEYS].sort());
    for (const key of OBJECT_KEYS) {
      expect(OBJECT_CATALOG[key].key).toBe(key);
      expect(ok(withScene({ objects: [object({ source: { kind: 'catalog', key } })] })), key).toBe(
        true,
      );
    }
  });

  it('keeps documents without any of the new fields exactly as they are', () => {
    const doc = withScene();
    expect(SiteDocument.parse(doc)).toEqual(doc);
  });

  it('stores how far something is open, for the object and for a step of a story', () => {
    const laptop = object({ source: { kind: 'catalog', key: 'laptop' } });
    const at = (open: number) => {
      const scene = createScene('scroll_explainer', 'Test');
      scene.objects = [laptop];
      scene.steps![1]!.poses = [{ objectId: laptop.id, open }];
      return withScene(scene);
    };
    for (const v of [0, 0.35, 1]) {
      expect(ok(withScene({ objects: [{ ...laptop, open: v }] }))).toBe(true);
      const story = at(v);
      expect(SiteDocument.parse(story)).toEqual(story);
    }
    for (const v of [-0.1, 1.1, Number.NaN]) {
      expect(ok(withScene({ objects: [{ ...laptop, open: v }] }))).toBe(false);
      expect(ok(at(v))).toBe(false);
    }
  });

  it('is open as far as the document says, or as the catalog shows it', () => {
    const of = (key: SceneObject['source'] & { kind: 'catalog' }) => ({ source: key });
    const laptop = of({ kind: 'catalog', key: 'laptop' });
    expect(openingOf(laptop)).toBe(1);
    expect(openingOf({ ...laptop, open: 0 })).toBe(0);
    expect(openingOf(of({ kind: 'catalog', key: 'voxigon' }))).toBe(0);
    expect(openingOf(of({ kind: 'catalog', key: 'sphere' }))).toBe(0);
  });

  it('rejects unknown shapes, impossible numbers, duplicate IDs and too many objects', () => {
    const bad = (o: unknown) => withScene({ objects: [o as SceneObject] });
    expect(ok(bad(object({ source: { kind: 'catalog', key: 'teapot' as never } })))).toBe(false);
    expect(ok(bad(object({ scale: [0, 1, 1] })))).toBe(false);
    expect(ok(bad(object({ position: [Number.NaN, 0, 0] })))).toBe(false);
    expect(ok(bad(object({ rotation: [0, 720, 0] })))).toBe(false);
    expect(ok(bad(object({ material: { kind: 'matte', color: 'red' } })))).toBe(false);
    const same = object();
    expect(ok(withScene({ objects: [same, structuredClone(same)] }))).toBe(false);
    const many = (n: number) => Array.from({ length: n }, () => object());
    expect(ok(withScene({ objects: many(MAX_SCENE_OBJECTS) }))).toBe(true);
    expect(ok(withScene({ objects: many(MAX_SCENE_OBJECTS + 1) }))).toBe(false);
  });

  it('counts pictures, models and backgrounds as assets in use', () => {
    const doc = withScene({
      objects: [
        object({
          source: { kind: 'catalog', key: 'phone' },
          image: { assetId: '11111111-1111-4111-8111-111111111111' },
        }),
        object({
          source: { kind: 'model', asset: { assetId: '22222222-2222-4222-8222-222222222222' } },
        }),
      ],
    });
    doc.pages[0]!.sections[0]!.style = {
      background: {
        kind: 'image',
        asset: { assetId: '33333333-3333-4333-8333-333333333333' },
        dim: 40,
      },
    };
    expect(
      collectAssetRefs(SiteDocument.parse(doc))
        .map((r) => r.assetId)
        .sort(),
    ).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ]);
  });
});

describe('section style', () => {
  it('can be edited like any other field and undone', () => {
    const doc = createStarterDocument({ name: 'Test' });
    const page = doc.pages[0]!;
    const style: SectionStyle = {
      padTop: 120,
      valign: 'start',
      variant: 'split',
      background: { kind: 'color', color: '#101010' },
      mobile: { padTop: 40, valign: 'end' },
    };
    const { document: next, inverse } = applyOps(doc, [
      {
        op: 'update_section',
        pageId: page.id,
        sectionId: page.sections[0]!.id,
        changes: { style },
      },
    ]);
    expect(next.pages[0]!.sections[0]!.style).toEqual(style);
    expect(doc.pages[0]!.sections[0]!.style).toBeUndefined();
    expect(applyOps(next, inverse).document).toEqual(doc);
  });

  it('offers at least one arrangement per section type, and stores all of them', () => {
    for (const [type, variants] of Object.entries(SECTION_VARIANTS)) {
      expect(variants.length, type).toBeGreaterThan(0);
      if (type === 'extension_block') continue;
      for (const variant of variants) {
        const doc = createStarterDocument({ name: 'Test' });
        doc.pages[0]!.sections.push({ ...createSection(type as 'text'), style: { variant } });
        expect(ok(doc), `${type}/${variant}`).toBe(true);
      }
    }
  });

  it('rejects sizes outside the page', () => {
    const doc = createStarterDocument({ name: 'Test' });
    for (const style of [{ padTop: -1 }, { width: 100 }, { columns: 9 }, { minHeight: 140 }]) {
      doc.pages[0]!.sections[0]!.style = style as SectionStyle;
      expect(ok(doc), JSON.stringify(style)).toBe(false);
    }
  });
});
