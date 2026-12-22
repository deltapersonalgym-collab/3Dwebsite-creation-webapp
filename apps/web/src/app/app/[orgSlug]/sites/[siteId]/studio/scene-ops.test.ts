import {
  applyOps,
  createScene,
  createStarterDocument,
  newId,
  Scene as SceneSchema,
  type EditOp,
  type Scene,
  type SceneObject,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import {
  cameraAt,
  cameraChanges,
  movesAnew,
  nearestAngles,
  ownPose,
  stepIndex,
  stepsWithCopy,
  stepsWithoutObject,
  transformAt,
  transformChanges,
  withoutPose,
  withoutStep,
  withStep,
} from './scene-ops';

const cube = (id = newId('object')) => ({
  id,
  source: { kind: 'catalog' as const, key: 'box' as const },
  position: [1, 0, 0] as [number, number, number],
  rotation: [0, 0, 0] as [number, number, number],
  scale: [1, 1, 1] as [number, number, number],
});

/** Saves the change the way the editor does, including the schema check. */
function save(scene: Scene, changes: Record<string, unknown> | null): Scene {
  const doc = createStarterDocument({ name: 'Test' });
  doc.pages[0]!.scene = scene;
  const op: EditOp = { op: 'update_scene', pageId: doc.pages[0]!.id, changes: changes! };
  const next = applyOps(doc, [op]).document.pages[0]!.scene!;
  expect(SceneSchema.parse(next)).toEqual(next);
  return next;
}

const still = (): Scene => ({ ...createScene('product_turntable', 'Lamp'), objects: [cube()] });
const story = (): Scene => ({ ...createScene('scroll_explainer', 'Lamp'), objects: [cube()] });

describe('objects', () => {
  it('moves an object and leaves the rest of it alone', () => {
    const s = still();
    const id = s.objects![0]!.id;
    const next = save(s, transformChanges(s, id, 0, { position: [2.00049, -0.00001, 0] }));
    expect(next.objects![0]).toEqual({ ...s.objects![0], position: [2, 0, 0] });
  });

  it('keeps values inside the limits of the document', () => {
    const s = still();
    const id = s.objects![0]!.id;
    const next = save(
      s,
      transformChanges(s, id, 0, {
        position: [900, 0, 0],
        rotation: [725, 0, -365],
        scale: [0, 99, 1],
      }),
    );
    expect(next.objects![0]).toMatchObject({
      position: [100, 0, 0],
      rotation: [5, 0, -5],
      scale: [0.01, 50, 1],
    });
  });

  it('places the main model through the ID of the scene', () => {
    const s: Scene = {
      ...createScene('product_turntable', 'Lamp'),
      model: { asset: { assetId: '5f0c1f3e-0a61-4c53-9a39-1f4b8f3f7a10' } },
    };
    expect(transformAt(s, s.id, 0)).toMatchObject({ position: [0, 0, 0], scale: [1, 1, 1] });
    const next = save(s, transformChanges(s, s.id, 0, { rotation: [0, 90, 0] }));
    expect(next.model!.transform).toEqual({
      position: [0, 0, 0],
      rotation: [0, 90, 0],
      scale: [1, 1, 1],
    });
    expect(next.model!.asset).toEqual(s.model!.asset);
  });

  it('says so when the object is gone', () => {
    expect(transformAt(still(), 'obj_missing01', 0)).toBeNull();
    expect(transformChanges(still(), 'obj_missing01', 0, { position: [0, 0, 0] })).toBeNull();
  });
});

describe('objects in a scroll story', () => {
  it('moves the object at the first step for the whole story', () => {
    const s = story();
    const id = s.objects![0]!.id;
    const next = save(s, transformChanges(s, id, 0, { position: [0, 1, 0] }));
    expect(next.steps).toEqual(s.steps);
    expect([0, 1, 2].map((i) => transformAt(next, id, i)!.position[1])).toEqual([1, 1, 1]);
  });

  it('moves it from a later step on', () => {
    const s = story();
    const id = s.objects![0]!.id;
    const a = save(s, transformChanges(s, id, 1, { position: [0, 2, 0] }));
    expect(a.objects).toEqual(s.objects);
    expect([0, 1, 2].map((i) => transformAt(a, id, i)!.position[1])).toEqual([0, 2, 2]);
    const b = save(a, transformChanges(a, id, 1, { rotation: [0, 45, 0] }));
    expect(b.steps![1]!.poses).toEqual([
      { objectId: id, position: [0, 2, 0], rotation: [0, 45, 0] },
    ]);
  });

  it('changes the first step itself when that step has a pose', () => {
    const s = story();
    const id = s.objects![0]!.id;
    s.steps![0]!.poses = [{ objectId: id, position: [0, 0, 3] }];
    const a = save(s, transformChanges(s, id, 0, { position: [0, 0, 4] }));
    expect(a.objects).toEqual(s.objects);
    expect(transformAt(a, id, 0)!.position).toEqual([0, 0, 4]);
    // The step says nothing about the angle, so that one belongs to the object
    const b = save(a, transformChanges(a, id, 0, { rotation: [0, 10, 0] }));
    expect(b.objects![0]!.rotation).toEqual([0, 10, 0]);
  });

  it('opens and closes something from step to step', () => {
    const s = story();
    const laptop: SceneObject = { ...cube(), source: { kind: 'catalog', key: 'laptop' } };
    s.objects = [laptop];
    const open = (x: Scene) => [0, 1, 2].map((i) => transformAt(x, laptop.id, i)!.open);
    expect(open(s)).toEqual([1, 1, 1]);
    const a = save(s, transformChanges(s, laptop.id, 0, { open: 0 }));
    expect(a.objects![0]).toEqual({ ...laptop, open: 0 });
    const b = save(a, transformChanges(a, laptop.id, 1, { open: 0.72 }));
    expect(open(b)).toEqual([0, 0.72, 0.72]);
    // Closed is a value of its own, not the absence of one
    const c = save(b, transformChanges(b, laptop.id, 2, { open: 0 }));
    expect(open(c)).toEqual([0, 0.72, 0]);
    expect(ownPose(c, laptop.id, 2)).toEqual(['open']);
    const d = save(c, transformChanges(c, laptop.id, 2, { open: 0.2 }));
    expect(d.steps![2]!.poses).toEqual([{ objectId: laptop.id, open: 0.2 }]);
    expect(open(save(d, withoutPose(d, laptop.id, 2, 'open')))).toEqual([0, 0.72, 0.72]);
  });

  it('works on the step that is nearest', () => {
    expect([0, 0.4, 0.6, 1.5, 9].map((p) => stepIndex(story(), p))).toEqual([0, 0, 1, 2, 2]);
    expect(stepIndex(still(), 3)).toBe(0);
  });
});

describe('camera', () => {
  it('turns and lifts the camera without changing its distance', () => {
    const s = still();
    const next = save(s, cameraChanges(s, 'desktop', 0, { azimuth: 40, elevation: 30 }));
    const v = cameraAt(next, 'desktop', 0);
    expect(v.azimuth).toBe(40);
    expect(v.elevation).toBeCloseTo(30, 1);
    expect(v.distance).toBe(s.camera.distance);
  });

  it('keeps the angle when only the distance changes', () => {
    const s = still();
    const before = cameraAt(s, 'desktop', 0).elevation;
    const next = save(s, cameraChanges(s, 'desktop', 0, { distance: 8 }));
    expect(cameraAt(next, 'desktop', 0).elevation).toBeCloseTo(before, 1);
  });

  it('gives a phone its own direction and leaves the computer alone', () => {
    const s = still();
    const next = save(
      s,
      cameraChanges(s, 'mobile', 0, { azimuth: -20, distance: 6, elevation: 50, shift: [0, 20] }),
    );
    expect(next.camera).toEqual(s.camera);
    expect(next.mobile).toEqual({ ...s.mobile, azimuth: -20, distance: 6, shift: [0, 20] });
  });

  it('changes one step of a story', () => {
    const s = story();
    const next = save(s, cameraChanges(s, 'desktop', 1, { azimuth: 95, shift: [10, 0] }));
    expect(next.steps![0]).toEqual(s.steps![0]);
    expect(next.steps![1]!.camera).toEqual({
      ...s.steps![1]!.camera,
      azimuth: 95,
      shift: [10, 0],
    });
    expect(next.camera).toEqual(s.camera);
  });

  it('stays inside the limits', () => {
    const s = still();
    const next = save(
      s,
      cameraChanges(s, 'desktop', 0, {
        azimuth: 725,
        elevation: 89.9,
        distance: 80,
        shift: [90, -90],
      }),
    );
    expect(next.camera).toMatchObject({ azimuth: 5, distance: 50, height: 20, shift: [60, -60] });
  });
});

describe('steps', () => {
  it('adds one that has turned on from the step before', () => {
    const s = story();
    const next = save(s, withStep(s, 0, { id: newId('item'), caption: 'Next' }));
    expect(next.steps).toHaveLength(4);
    expect(next.steps![1]!.caption).toBe('Next');
    expect(next.steps![1]!.camera).toEqual({
      ...s.steps![0]!.camera,
      azimuth: s.steps![0]!.camera.azimuth + 45,
    });
    expect(next.steps!.filter((_, i) => i !== 1)).toEqual(s.steps);
  });

  it('starts a story from the camera of the scene', () => {
    const s = { ...story(), steps: undefined };
    const next = save(s, withStep(s, -1, { id: newId('item'), caption: 'First' }));
    expect(next.steps).toHaveLength(1);
    expect(next.steps![0]!.camera.distance).toBe(s.camera.distance);
  });

  it('leaves the later steps looking the same when one is taken out', () => {
    let s = story();
    const id = s.objects![0]!.id;
    s = save(s, transformChanges(s, id, 1, { position: [0, 2, 0], rotation: [0, 30, 0] }));
    s = save(s, transformChanges(s, id, 2, { rotation: [0, 90, 0] }));
    const before = transformAt(s, id, 2);
    const next = save(s, withoutStep(s, 1));
    expect(next.steps).toHaveLength(2);
    expect(transformAt(next, id, 1)).toEqual(before);
    expect(transformAt(next, id, 0)).toEqual(transformAt(s, id, 0));
  });

  it('lets go of what a step set by itself', () => {
    let s = story();
    const id = s.objects![0]!.id;
    const before = structuredClone(s);
    s = save(s, transformChanges(s, id, 1, { position: [0, 2, 0], rotation: [0, 30, 0] }));
    expect(ownPose(s, id, 1)).toEqual(['position', 'rotation']);
    expect(ownPose(s, id, 0)).toEqual([]);
    s = save(s, withoutPose(s, id, 1, 'position'));
    expect(ownPose(s, id, 1)).toEqual(['rotation']);
    expect(transformAt(s, id, 1)!.position).toEqual(transformAt(s, id, 0)!.position);
    s = save(s, withoutPose(s, id, 1, 'rotation'));
    expect(s).toEqual(before);
  });

  it('ignores the steps a scene keeps from a former story', () => {
    const s: Scene = { ...story(), preset: 'product_turntable' };
    const next = save(s, cameraChanges(s, 'desktop', 1, { azimuth: 10 }));
    expect(next.steps).toEqual(s.steps);
    expect(next.camera.azimuth).toBe(10);
    expect(stepIndex(s, 2)).toBe(0);
  });
});

describe('angles of a drag', () => {
  it('go on from where they were', () => {
    expect(nearestAngles([-170, 0, 0], [175, 0, 0])).toEqual([190, 0, 0]);
    expect(nearestAngles([0, -10, 0], [0, 355, 0])).toEqual([0, 350, 0]);
    expect(nearestAngles([5, 6, 7], [0, 0, 0])).toEqual([5, 6, 7]);
  });
  it('do not flip when a turn passes a quarter', () => {
    // three.js writes a turn of 100 degrees around y as x and z turned by 180
    expect(nearestAngles([180, 80, 180], [0, 95, 0])).toEqual([0, 100, 0]);
    expect(nearestAngles([-180, 80, -180], [0, 95, 0])).toEqual([0, 100, 0]);
  });
  it('stay within what the fields take', () => {
    for (const a of [-359, -180, 0, 90, 359])
      for (const b of [-350, 0, 350])
        for (const v of nearestAngles([a, a / 2, -a], [b, b, b]))
          expect(Math.abs(v)).toBeLessThanOrEqual(360);
  });
});

describe('objects of a story', () => {
  const story = () => {
    const [a, b] = [cube(), cube()];
    const scene: Scene = {
      ...createScene('scroll_explainer', 'A', 'en'),
      objects: [a, b],
    };
    scene.steps = scene.steps!.map((x, i) => ({
      ...x,
      poses:
        i === 0
          ? [{ objectId: a.id, position: [0, 1, 0] }]
          : [
              { objectId: a.id, position: [0, 2, 0] },
              { objectId: b.id, rotation: [0, 90, 0] },
            ],
    }));
    return { scene, a, b };
  };
  it('take their copy along through every step', () => {
    const { scene, a, b } = story();
    const copy = cube();
    const steps = stepsWithCopy(scene, a.id, copy.id, ([x, y, z]) => [x + 1, y, z])!;
    expect(steps.map((x) => x.poses)).toEqual(
      scene.steps!.map((_, i) => [
        { objectId: a.id, position: [0, i === 0 ? 1 : 2, 0] },
        { objectId: copy.id, position: [1, i === 0 ? 1 : 2, 0] },
        ...(i === 0 ? [] : [{ objectId: b.id, rotation: [0, 90, 0] }]),
      ]),
    );
    save({ ...scene, objects: [a, copy, b] }, { steps });
  });
  it('leave no pose behind when they go', () => {
    const { scene, a, b } = story();
    const steps = stepsWithoutObject(scene, a.id)!;
    expect(steps[0]).not.toHaveProperty('poses');
    expect(steps[1]!.poses).toEqual([{ objectId: b.id, rotation: [0, 90, 0] }]);
    save({ ...scene, objects: [b] }, { steps });
  });
  it('write nothing where no step moves anything', () => {
    const scene: Scene = { ...createScene('scroll_explainer', 'A', 'en'), objects: [cube()] };
    expect(stepsWithoutObject(scene, scene.objects![0]!.id)).toBeNull();
  });
});

describe('movement worth showing', () => {
  const lamp = (): Scene => ({ ...createScene('product_turntable', 'Lamp'), objects: [cube()] });
  const turning = (scene: Scene, changes: Partial<Scene['motion']>): Scene => ({
    ...scene,
    motion: { ...scene.motion, autoRotate: true, ...changes },
  });

  it('is a new speed, and a turntable or an object that starts to move', () => {
    const at6 = turning(lamp(), { rotateSpeed: 6 });
    expect(movesAnew(at6, turning(at6, { rotateSpeed: 3 }))).toBe(true);
    expect(movesAnew({ ...at6, motion: { ...at6.motion, autoRotate: false } }, at6)).toBe(true);
    const [box] = at6.objects!;
    const floats: Scene = {
      ...at6,
      objects: [{ ...box!, motion: { kind: 'float', speed: 1, amount: 0.5 } }],
    };
    expect(movesAnew(at6, floats)).toBe(true);
  });
  it('is not a change to something else, nor to what then stands still', () => {
    const at6 = turning(lamp(), { rotateSpeed: 6 });
    const [box] = at6.objects!;
    expect(movesAnew(at6, { ...at6, objects: [{ ...box!, position: [2, 0, 0] }] })).toBe(false);
    expect(movesAnew(at6, { ...at6, motion: { ...at6.motion, autoRotate: false } })).toBe(false);
    expect(movesAnew(at6, turning(at6, { rotateSpeed: 0 }))).toBe(false);
  });
  it('is not an object that was only just added, because it is about to be placed', () => {
    const at6 = turning(lamp(), { rotateSpeed: 6 });
    const added: Scene = {
      ...at6,
      objects: [...at6.objects!, { ...cube(), motion: { kind: 'spin', speed: 1, amount: 1 } }],
    };
    expect(movesAnew(at6, added)).toBe(false);
  });
});
