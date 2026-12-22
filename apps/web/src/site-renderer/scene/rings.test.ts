import { Object3D, PerspectiveCamera, Quaternion, Vector2, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AXES, Hold, onRing, ringAt, ringRadius, turned, type Axis, type Place } from './rings';

const view = new Vector2(1000, 800);
function setup(from: [number, number, number], turn = new Quaternion()) {
  const camera = new PerspectiveCamera(30, view.x / view.y, 0.1, 100);
  camera.position.set(...from);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const place: Place = { center: new Vector3(), turned: turn, radius: 1 };
  const pixel = (p: Vector3) => {
    const q = p.clone().project(camera);
    return new Vector2(((q.x + 1) / 2) * view.x, ((1 - q.y) / 2) * view.y);
  };
  const on = (axis: Axis, angle: number) => onRing(place, axis, angle);
  const near = (axis: Axis, angle: number) =>
    on(axis, angle).dot(camera.position.clone().sub(on(axis, angle))) > 0;
  return { camera, place, pixel, on, near };
}

describe('how large the rings are', () => {
  const perPixel = 0.005;
  it('they lie on the ball around the object', () => {
    expect(ringRadius(1, 800, perPixel)).toBeCloseTo(1.004);
  });
  it('a small object still gets rings that can be taken', () => {
    expect(ringRadius(0.02, 800, perPixel) / perPixel).toBeCloseTo(72);
  });
  it('an object larger than the picture does not push them out of it', () => {
    expect(ringRadius(40, 800, perPixel) / perPixel).toBeCloseTo(376);
  });
});

describe('finding a ring', () => {
  const { camera, place, pixel, on, near } = setup([3, 2, 5]);

  it('takes the ring under the pointer, with the place on it', () => {
    let tried = 0;
    for (const axis of AXES)
      for (let i = 0; i < 40; i++) {
        const angle = (i / 40) * Math.PI * 2;
        if (!near(axis, angle)) continue;
        const hit = ringAt(pixel(on(axis, angle)), place, camera, view, 9)!;
        const found = on(hit.axis, hit.angle);
        // Where two rings cross, either one is right
        expect(pixel(found).distanceTo(pixel(on(axis, angle)))).toBeLessThan(1);
        tried++;
      }
    expect(tried).toBeGreaterThan(40);
  });

  it('nothing inside the ball, outside of it or on the far side', () => {
    expect(ringAt(new Vector2(20, 20), place, camera, view, 9)).toBeNull();
    const far = AXES.flatMap((axis) =>
      Array.from({ length: 60 }, (_, i) => [axis, (i / 60) * Math.PI * 2] as const),
    ).filter(([axis, angle]) => !near(axis, angle));
    expect(far.length).toBeGreaterThan(60);
    const taken = far.filter(([axis, angle]) => {
      const at = pixel(on(axis, angle));
      const hit = ringAt(at, place, camera, view, 4);
      return hit && hit.axis === axis && Math.abs(hit.angle - angle) < 0.05;
    });
    // Only where the far half begins, at the outline of the ball
    expect(taken.length).toBeLessThan(8);
  });
});

describe('turning', () => {
  it('a ring seen from the front follows the pointer around its center', () => {
    const { camera, place, pixel, on } = setup([0, 0, 6]);
    const hold = new Hold(pixel(on('z', 0)), { axis: 'z', angle: 0 }, place, camera, view);
    for (let i = 1; i <= 150; i++) hold.move(pixel(on('z', (i / 100) * Math.PI)));
    // One and a half times half a turn, over the seam at 180 degrees
    expect(hold.angle).toBeCloseTo(1.5 * Math.PI, 5);
    for (let i = 150; i >= -250; i--) hold.move(pixel(on('z', (i / 100) * Math.PI)));
    expect(hold.angle).toBeCloseTo(-2.5 * Math.PI, 5);
  });

  it('a ring seen from the side keeps its near point under the pointer', () => {
    const { camera, place, pixel, on, near } = setup([0, 0.6, 6]);
    for (const axis of ['x', 'y'] as const) {
      // The point nearest to the viewer
      const angle = axis === 'x' ? Math.PI / 2 : 0;
      expect(near(axis, angle)).toBe(true);
      const hold = new Hold(pixel(on(axis, angle)), { axis, angle }, place, camera, view);
      for (const by of [0.1, 0.25, -0.2]) {
        const to = pixel(on(axis, angle + by));
        const got = pixel(on(axis, angle + hold.move(to)));
        expect(got.distanceTo(to), `${axis} ${by}`).toBeLessThan(6);
        expect(Math.sign(hold.angle)).toBe(Math.sign(by));
      }
    }
  });

  it('works for objects that are turned already', () => {
    const { camera, place, pixel, on } = setup(
      [2, 1, 6],
      new Quaternion().setFromAxisAngle(new Vector3(1, 2, 0.5).normalize(), 0.8),
    );
    for (const axis of AXES) {
      const angle = Array.from({ length: 60 }, (_, i) => (i / 60) * Math.PI * 2).reduce((a, b) =>
        on(axis, a).distanceTo(camera.position) < on(axis, b).distanceTo(camera.position) ? a : b,
      );
      const hold = new Hold(pixel(on(axis, angle)), { axis, angle }, place, camera, view);
      const to = pixel(on(axis, angle + 0.15));
      expect(hold.move(to)).toBeGreaterThan(0.1);
      expect(hold.angle).toBeLessThan(0.2);
    }
  });

  it('gives the rotation inside the parent, whichever way that one is turned', () => {
    const parent = new Object3D();
    parent.rotation.set(0.4, 1.1, -0.3);
    const node = new Object3D();
    node.rotation.set(0.2, -0.5, 0.9);
    parent.add(node);
    parent.updateMatrixWorld(true);
    const before = node.getWorldQuaternion(new Quaternion());
    const axis = new Vector3(0, 1, 0).applyQuaternion(before);
    node.quaternion.copy(turned(node, before, axis, 0.7));
    node.updateMatrixWorld(true);
    const after = node.getWorldQuaternion(new Quaternion());
    const want = new Quaternion().setFromAxisAngle(axis, 0.7).multiply(before);
    expect(after.angleTo(want)).toBeLessThan(1e-6);
  });
});
