import type { Scene } from '@mirai/site-schema';
import {
  Box3,
  Color,
  Plane,
  Quaternion,
  Raycaster,
  Scene as ThreeScene,
  Vector2,
  Vector3,
  type Object3D,
} from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { EngineInternals, SceneEngine } from '@/site-renderer/scene/engine';
import { Outline } from '@/site-renderer/scene/outline';
import { Rings, turned, type Hold } from '@/site-renderer/scene/rings';
import type { Device } from '../model';
import {
  cameraAt,
  cameraChanges,
  nearestAngles,
  sharesElevation,
  transformAt,
  transformChanges,
  type CameraView,
} from '../scene-ops';

export type ToolMode = 'move' | 'turn' | 'size';
type Changes = Record<string, unknown>;

export interface ToolHost {
  /** The scene as it was before the drag. Changes always start from here. */
  scene(): Scene;
  /** The scene as it is on screen, with changes that are not saved yet. */
  shown(): Scene;
  /** Step of the story that is on screen. */
  step(): number;
  device(): Device;
  /** What may be changed of the camera. One language alone only has some of its settings to itself. */
  camera(changes: Changes): Changes;
  /** Shows a change without saving it. Null takes it away. */
  preview(changes: Changes | null): void;
  commit(changes: Changes): void;
  /** Shows a change and saves it after a pause. */
  type(key: string, changes: Changes): void;
  cursor(name: string | null): void;
}

export interface ToolPointer {
  clientX: number;
  clientY: number;
  shiftKey: boolean;
  altKey: boolean;
}

/** Length of an arrow on screen, in pixels, and at most as a share of the height of the picture. */
const HANDLE = 88;
const SHARE = 0.32;
/** How far from a ring it can still be taken, in pixels. */
const REACH = 9;
const RAD = 180 / Math.PI;

type Drag =
  | { kind: 'handle' }
  | { kind: 'ring'; hold: Hold; start: Quaternion }
  | { kind: 'body'; plane: Plane; from: Vector3; start: Vector3 }
  | { kind: 'orbit' | 'shift' | 'look'; x: number; y: number }
  | { kind: 'pinch'; distance: number };

/**
 * Hands on the 3D: arrows, rings and direct dragging for the selected object, and the camera itself
 * when the scene as a whole is selected. It draws over the finished picture of the engine and writes
 * through `scene-ops`, so that a drag and a number in the inspector always mean the same place.
 */
export class SceneTool {
  private readonly at: EngineInternals;
  private readonly controls: TransformControls;
  private readonly over = new ThreeScene();
  private readonly rings: Rings;
  private readonly outline = new Outline();
  private readonly ray = new Raycaster();
  private readonly offFrame: () => void;
  private turning = false;
  private selected: string | null = null;
  private hovered: string | null = null;
  private drag: Drag | null = null;
  /** Lowest point of the dragged object when it stood on something. */
  private stood: number | null = null;
  private changes: Changes | null = null;
  private frame = 0;
  private release = 0;

  constructor(
    private readonly engine: SceneEngine,
    private readonly host: ToolHost,
  ) {
    this.at = engine.internals();
    this.controls = new TransformControls(this.at.camera, null);
    this.controls.showE = false;
    this.controls.showXYZE = false;
    const css = getComputedStyle(document.documentElement);
    const token = (name: string, or: string) => css.getPropertyValue(name).trim() || or;
    const axes = {
      x: token('--vx-x', '#ff4d4d'),
      y: token('--vx-y', '#7ac943'),
      z: token('--vx-z', '#2b8cff'),
    };
    const hex = (color: string) => new Color(color).getHex();
    this.controls.setColors(hex(axes.x), hex(axes.y), hex(axes.z), 0xffffff);
    this.rings = new Rings(this.at, axes);
    this.outline.color = new Color(token('--vx-select', '#2b8cff'));
    this.over.add(this.controls.getHelper());
    this.controls.addEventListener('objectChange', () => this.onHandle());
    this.offFrame = this.at.onFrame(() => this.draw());
  }

  /** The object with handles, or null for the scene as a whole. */
  select(id: string | null) {
    if (this.selected === id && (!id || this.controls.object)) return;
    this.cancel();
    this.selected = id;
    this.attach();
    this.at.paint();
  }

  /** Objects are loaded one by one, so the selected one may appear only later. */
  private attach() {
    const node = this.selected ? this.at.node(this.selected) : null;
    const hidden = !node?.visible || !node.parent;
    if (hidden) {
      if (this.controls.object) this.controls.detach();
    } else if (this.controls.object !== node) this.controls.attach(node);
  }

  set mode(mode: ToolMode) {
    this.turning = mode === 'turn';
    this.rings.active = null;
    this.controls.axis = null;
    this.controls.setMode(mode === 'size' ? 'scale' : 'translate');
    this.controls.setSpace(mode === 'move' ? 'world' : 'local');
    this.at.paint();
  }

  /** The page was zoomed. Handles keep their length on screen, so they are drawn again. */
  rescale() {
    this.at.paint();
  }

  /** Whether the press took hold of the object or one of its handles. */
  get grabbed() {
    return this.drag?.kind === 'handle' || this.drag?.kind === 'ring' || this.drag?.kind === 'body';
  }

  /* ---- pointer ---- */

  private rect() {
    return this.at.renderer.domElement.getBoundingClientRect();
  }
  private ndc(p: { clientX: number; clientY: number }): Vector2 {
    const r = this.rect();
    return new Vector2(
      ((p.clientX - r.left) / r.width) * 2 - 1,
      1 - ((p.clientY - r.top) / r.height) * 2,
    );
  }
  /** In pixels from the upper left corner of the picture. */
  private pixels(p: { clientX: number; clientY: number }): [number, number] {
    const r = this.rect();
    return [p.clientX - r.left, p.clientY - r.top];
  }
  private ring(p: { clientX: number; clientY: number }) {
    return this.turning && this.controls.object ? this.rings.pick(...this.pixels(p), REACH) : null;
  }
  /** The object under the pointer. The stand-in of a scene without a model is not one. */
  private under(at: Vector2): string | null {
    const id = this.engine.pick(at.x, at.y);
    const scene = this.host.shown();
    return id === scene.id && !scene.model ? null : id;
  }

  hover(p: ToolPointer | null) {
    if (this.drag) return;
    const at = p && this.ndc(p);
    const state = () => `${this.controls.axis} ${this.rings.active} ${this.hovered}`;
    const before = state();
    this.rings.active = (p && this.ring(p)?.axis) ?? null;
    if (at && this.controls.object && !this.turning) this.controls.pointerHover(asPointer(at, -1));
    else this.controls.axis = null;
    const handle = this.controls.axis ?? this.rings.active;
    const id = at && !handle ? this.under(at) : null;
    this.hovered = id;
    this.host.cursor(
      !at
        ? null
        : handle
          ? 'pointer'
          : id && id === this.selected
            ? 'move'
            : id
              ? 'pointer'
              : 'grab',
    );
    if (before !== state()) this.at.paint();
  }

  down(p: ToolPointer) {
    this.cancel();
    const at = this.ndc(p);
    if (this.selected) {
      const node = this.controls.object;
      if (node) {
        const ring = this.ring(p);
        if (ring) {
          this.grip(node);
          this.rings.active = ring.axis;
          this.rings.held = true;
          this.drag = {
            kind: 'ring',
            hold: this.rings.hold(...this.pixels(p), ring),
            start: node.getWorldQuaternion(new Quaternion()),
          };
          this.host.cursor('grabbing');
          this.at.paint();
          return;
        }
        if (!this.turning) this.controls.pointerHover(asPointer(at, 0));
        if (this.controls.axis) {
          this.grip(node);
          this.controls.pointerDown(asPointer(at, 0));
          this.drag = { kind: 'handle' };
          return;
        }
        if (this.under(at) === this.selected) return this.takeBody(node, at, p.altKey);
      }
      this.drag = { kind: 'look', x: p.clientX, y: p.clientY };
    } else {
      this.drag = { kind: p.shiftKey ? 'shift' : 'orbit', x: p.clientX, y: p.clientY };
    }
    this.host.cursor('grabbing');
  }

  /** What stands on the floor slides along it; what floats follows the pointer. Alt swaps the two. */
  private takeBody(node: Object3D, at: Vector2, swap: boolean) {
    this.ray.setFromCamera(at, this.at.camera);
    const hit = this.ray.intersectObject(node, true).find((h) => h.object.visible);
    if (!hit) return;
    this.grip(node);
    const slides = (this.stood !== null) !== swap;
    const normal = slides
      ? new Vector3(0, 1, 0)
      : this.at.camera.getWorldDirection(new Vector3()).negate();
    this.drag = {
      kind: 'body',
      plane: new Plane().setFromNormalAndCoplanarPoint(normal, hit.point),
      from: hit.point.clone(),
      start: node.position.clone(),
    };
    this.host.cursor('grabbing');
  }

  move(p: ToolPointer) {
    const { drag } = this;
    if (!drag) return this.hover(p);
    const fine = p.shiftKey;
    if (drag.kind === 'handle') {
      this.controls.translationSnap = fine ? 0.1 : null;
      this.controls.scaleSnap = fine ? 0.1 : null;
      this.controls.pointerMove(asPointer(this.ndc(p), -1));
      return;
    }
    if (drag.kind === 'ring') return this.turn(drag, p);
    if (drag.kind === 'body') return this.moveBody(drag, p);
    if (drag.kind === 'pinch') return;
    const [dx, dy] = [p.clientX - drag.x, p.clientY - drag.y];
    if (drag.kind === 'look') {
      this.engine.nudge(-dx * 0.4, dy * 0.25);
      [drag.x, drag.y] = [p.clientX, p.clientY];
      return;
    }
    const [scene, device, step] = [this.host.scene(), this.host.device(), this.host.step()];
    const view = cameraAt(scene, device, step);
    if (drag.kind === 'shift') this.look(scene, { shift: this.shifted(view.shift, dx, dy) });
    else
      this.look(scene, {
        azimuth: view.azimuth - dx * 0.4,
        ...(sharesElevation(scene, device) ? {} : { elevation: view.elevation + dy * 0.3 }),
      });
  }

  private look(scene: Scene, change: Partial<CameraView>) {
    const { host } = this;
    this.show(host.camera(cameraChanges(scene, host.device(), host.step(), change)));
  }

  /** Where the picture lies after it was pushed by so many pixels. */
  private shifted([x, y]: [number, number], dx: number, dy: number): [number, number] {
    const { width, height } = this.rect();
    return [x + (dx / width) * 100, y - (dy / (height * this.engine.view().rise)) * 100];
  }

  /** Two fingers: together they move the picture, and what lies between them grows as they part. */
  pinch(dx: number, dy: number, spread: number) {
    if (this.drag?.kind !== 'pinch') {
      this.cancel();
      this.drag = { kind: 'pinch', distance: this.engine.view().distance };
    }
    const scene = this.host.scene();
    const { shift } = cameraAt(scene, this.host.device(), this.host.step());
    this.look(scene, {
      distance: this.drag.distance / spread,
      shift: this.shifted(shift, dx, dy),
    });
  }

  private turn({ hold, start }: Extract<Drag, { kind: 'ring' }>, p: ToolPointer) {
    const node = this.controls.object;
    if (!node) return;
    let angle = hold.move(new Vector2(...this.pixels(p)));
    const step = 15 / RAD;
    if (p.shiftKey) angle = Math.round(angle / step) * step;
    turned(node, start, hold.axis, angle, node.quaternion);
    this.settleOn(node, false);
    this.report(node);
  }

  private moveBody(drag: Extract<Drag, { kind: 'body' }>, p: ToolPointer) {
    const node = this.controls.object;
    if (!node) return;
    this.ray.setFromCamera(this.ndc(p), this.at.camera);
    const to = this.ray.ray.intersectPlane(drag.plane, new Vector3());
    if (!to) return;
    // Near the horizon a pixel means kilometers
    const reach = this.engine.view().distance * 2.5;
    const by = to.sub(drag.from).clampLength(0, reach);
    node.position.copy(drag.start).add(by);
    if (p.shiftKey)
      for (const k of ['x', 'y', 'z'] as const)
        if (Math.abs(by[k]) > 1e-6) node.position[k] = Math.round(node.position[k] * 10) / 10;
    this.settleOn(node, by.y !== 0);
    this.report(node);
  }

  up() {
    const { drag } = this;
    if (!drag) return;
    this.stopFrame();
    if (drag.kind === 'handle') this.controls.pointerUp(asPointer(new Vector2(), 0));
    const { changes } = this;
    this.end();
    if (changes) this.host.commit(changes);
    // Without a mouse nothing points at the handle any more
    this.at.paint();
  }

  /** Puts everything back as it was before the drag. */
  cancel() {
    const { drag } = this;
    if (!drag) return;
    this.stopFrame();
    if (drag.kind === 'handle') this.controls.pointerUp(asPointer(new Vector2(), 0));
    const shown = !!this.changes;
    this.end();
    if (shown) this.host.preview(null);
    this.at.paint();
  }

  private end() {
    this.drag = null;
    this.rings.held = false;
    this.changes = null;
    this.stood = null;
    this.host.cursor(null);
    // The engine takes the object back once the saved values have reached it
    cancelAnimationFrame(this.release);
    this.release = requestAnimationFrame(() => {
      this.release = requestAnimationFrame(() => {
        if (!this.drag) this.at.hold(null);
      });
    });
  }

  /** Pinching or Cmd/Ctrl + wheel over the selected scene moves the camera closer or away. */
  dolly(deltaY: number) {
    const [scene, device, step] = [this.host.shown(), this.host.device(), this.host.step()];
    const now = this.engine.view().distance;
    const distance = now * Math.exp(Math.max(-60, Math.min(60, deltaY)) * 0.004);
    this.host.type(
      `camera:${device}:${step}`,
      this.host.camera(
        cameraChanges(scene, device, step, { distance: Math.max(0.3, Math.min(50, distance)) }),
      ),
    );
  }

  /**
   * Arrow keys: sideways along the axis that runs most nearly across the screen, and up and down
   * for what floats, or back and forth for what stands on the floor.
   */
  nudge(dx: number, dy: number, far: boolean): boolean {
    const [id, node] = [this.selected, this.controls.object];
    const [scene, step] = [this.host.shown(), this.host.step()];
    const at = id && transformAt(scene, id, step);
    if (!id || !node || !at || this.drag) return false;
    const by = far ? 0.25 : 0.05;
    const right = new Vector3().setFromMatrixColumn(this.at.camera.matrixWorld, 0);
    const across = Math.abs(right.x) >= Math.abs(right.z) ? 0 : 2;
    const sign = Math.sign(right.getComponent(across)) || 1;
    const position = [...at.position] as [number, number, number];
    position[across] += dx * by * sign;
    const stands = this.standing(this.bottom(node));
    // Toward the viewer is right turned by a quarter
    if (stands) position[across === 0 ? 2 : 0] += dy * by * (across === 0 ? sign : -sign);
    else position[1] -= dy * by;
    const changes = transformChanges(scene, id, step, { position });
    if (changes) this.host.type(`object:${id}:${step}`, changes);
    return true;
  }

  /* ---- objects ---- */

  private readonly box = new Box3();
  private bottom(node: Object3D) {
    node.updateWorldMatrix(true, true);
    return this.box.setFromObject(node).min.y;
  }
  /** Without anything that shows the floor, nothing stands on it. */
  private standing(bottom: number) {
    const { stage } = this.at;
    return stage.floorShows && Math.abs(bottom - stage.level) < 0.03;
  }
  private grip(node: Object3D) {
    cancelAnimationFrame(this.release);
    this.at.hold(this.selected);
    const low = this.bottom(node);
    this.stood = this.standing(low) ? low : null;
  }

  /**
   * An object let down near the floor or near the top of another one stands on it. What stood on the
   * floor keeps standing while it is turned or scaled.
   */
  private settleOn(node: Object3D, lifted: boolean) {
    const low = this.bottom(node);
    if (!lifted) {
      if (this.stood !== null) node.position.y += this.stood - low;
      return;
    }
    const center = this.box.getCenter(new Vector3());
    const grounds = this.at.stage.floorShows ? [this.at.stage.level] : [];
    const other = new Box3();
    for (const o of this.host.scene().objects ?? []) {
      const it = o.id === this.selected || o.hidden ? null : this.at.node(o.id);
      if (!it) continue;
      other.setFromObject(it);
      const { min, max } = other;
      if (center.x > min.x && center.x < max.x && center.z > min.z && center.z < max.z)
        grounds.push(max.y);
    }
    // Eight pixels at the distance of the object
    const { camera } = this.at;
    const away = camera.position.distanceTo(center);
    const near = (8 / this.rect().height) * 2 * away * Math.tan(camera.fov / 2 / RAD);
    const ground = grounds.find((g) => Math.abs(g - low) < near);
    if (ground !== undefined) node.position.y += ground - low;
  }

  private onHandle() {
    const node = this.controls.object;
    if (!node || this.drag?.kind !== 'handle') return;
    const moves = this.controls.mode === 'translate';
    if (moves && !/Y/.test(this.controls.axis ?? '')) this.report(node);
    else {
      this.settleOn(node, moves);
      this.report(node);
    }
  }

  private report(node: Object3D) {
    const id = this.selected;
    const [scene, step] = [this.host.scene(), this.host.step()];
    const before = id && transformAt(scene, id, step);
    if (!id || !before) return;
    const { position: p, rotation: r, scale: s } = node;
    const next = {
      position: [p.x, p.y, p.z] as [number, number, number],
      rotation: nearestAngles([r.x * RAD, r.y * RAD, r.z * RAD], before.rotation),
      scale: [Math.abs(s.x), Math.abs(s.y), Math.abs(s.z)] as [number, number, number],
    };
    const other = (a: readonly number[], b: readonly number[]) =>
      a.some((v, i) => Math.abs(v - b[i]!) > 0.0005);
    const change = Object.fromEntries(
      (['position', 'rotation', 'scale'] as const)
        .filter((k) => other(next[k], before[k]))
        .map((k) => [k, next[k]]),
    );
    const changes = transformChanges(scene, id, step, change);
    if (!changes) return;
    // Left to itself the floor stays under the lowest object. Lifting that one must lift it off
    const lifts = Math.abs(next.position[1] - before.position[1]) > 0.0005 && this.moving();
    if (lifts && scene.stage?.level === undefined && scene.preset !== 'spatial_exhibit')
      changes.stage = { level: Math.round(this.at.stage.level * 1000) / 1000 };
    this.show(changes);
  }
  private moving() {
    return this.drag?.kind === 'body' || this.controls.mode === 'translate';
  }

  /** At most one preview per frame, however fast the mouse reports. */
  private show(changes: Changes) {
    this.changes = changes;
    this.at.paint();
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      if (this.changes) this.host.preview(this.changes);
    });
  }
  private stopFrame() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /* ---- drawing ---- */

  private draw() {
    const { renderer, camera, scene } = this.at;
    this.attach();
    const node = this.controls.object;
    if (this.hovered && this.hovered !== this.selected && !this.drag) {
      const over = this.at.node(this.hovered);
      if (over) this.outline.draw(renderer, scene, camera, over, 1, 0.75);
    }
    if (!node) return;
    this.outline.draw(renderer, scene, camera, node, 1.5, 1);
    if (this.turning) return this.rings.draw(node);
    const height = this.rect().height || 1;
    this.controls.size = Math.min(HANDLE / height, SHARE) / 0.1425;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.over, camera);
    renderer.autoClear = true;
  }

  dispose() {
    this.cancel();
    this.stopFrame();
    cancelAnimationFrame(this.release);
    this.at.hold(null);
    this.offFrame();
    this.host.cursor(null);
    this.controls.detach();
    // Not `controls.dispose()`: that removes listeners from an element, and here there is none
    (this.controls.getHelper() as Object3D & { dispose(): void }).dispose();
    this.outline.dispose();
    this.rings.dispose();
    this.at.paint();
  }
}

/** three.js wants the button along with the position. */
const asPointer = (at: Vector2, button: number) => ({ x: at.x, y: at.y, button }) as never;
