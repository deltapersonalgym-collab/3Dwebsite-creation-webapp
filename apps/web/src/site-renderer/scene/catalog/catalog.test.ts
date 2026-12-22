import { OBJECT_CATALOG, OBJECT_KEYS } from '@mirai/site-schema';
import { Box3, Mesh, type Object3D, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { buildObject, type BuiltObject } from './index';

/** The space the parts take, measured by their corners and not by the boxes around them. */
function bounds(o: BuiltObject): Box3 {
  o.root.updateMatrixWorld(true);
  const box = new Box3();
  o.root.traverse((m) => {
    if (m instanceof Mesh) box.expandByObject(m, true);
  });
  return box;
}
const height = (o: BuiltObject) => bounds(o).getSize(new Vector3()).y;

describe('the catalog', () => {
  it('builds every object at a size that fits the scene', () => {
    for (const key of OBJECT_KEYS) {
      const size = bounds(buildObject(key)).getSize(new Vector3());
      expect(Math.max(size.x, size.y, size.z), key).toBeGreaterThan(0.8);
      expect(Math.max(size.x, size.y, size.z), key).toBeLessThan(4.5);
    }
  });

  it('opens exactly the objects that the schema says can open', () => {
    const opens = OBJECT_KEYS.filter((key) => buildObject(key).open);
    expect(opens).toEqual(OBJECT_KEYS.filter((key) => OBJECT_CATALOG[key].opens !== undefined));
    expect(opens).toEqual(['voxigon', 'laptop']);
  });

  it('folds the laptop down onto its keys, not into them', () => {
    const laptop = buildObject('laptop');
    // As it comes out of the box
    const open = height(laptop);
    laptop.open!(1);
    expect(height(laptop)).toBeCloseTo(open, 9);
    laptop.open!(0.5);
    const half = height(laptop);
    laptop.open!(0);
    const closed = height(laptop);
    expect(open).toBeGreaterThan(1.3);
    expect(half).toBeLessThan(open);
    expect(closed).toBeLessThan(0.16);
    // Everything on the lid lies above everything on the base
    const [lid] = laptop.root.children.filter((o) => !(o instanceof Mesh));
    const base = laptop.root.children.filter((o) => o instanceof Mesh);
    const span = (o: Object3D) => new Box3().setFromObject(o, true);
    expect(span(lid!).min.y).toBeGreaterThan(Math.max(...base.map((o) => span(o).max.y)));
  });

  it('takes the two solids of the mark apart and puts them back together', () => {
    const mark = buildObject('voxigon');
    mark.open!(0);
    const closed = bounds(mark).getSize(new Vector3());
    mark.open!(1);
    const open = bounds(mark).getSize(new Vector3());
    expect(open.length()).toBeGreaterThan(closed.length() * 1.1);
    mark.open!(0);
    expect(bounds(mark).getSize(new Vector3()).distanceTo(closed)).toBeLessThan(1e-6);
  });
});
