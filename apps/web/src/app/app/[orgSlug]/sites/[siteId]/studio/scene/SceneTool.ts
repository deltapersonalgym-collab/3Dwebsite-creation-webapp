import type { Scene } from '@mirai/site-schema';
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  Plane,
  Raycaster,
  Scene as ThreeScene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Object3D,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { EngineInternals, SceneEngine } from '@/site-renderer/scene/engine';
import type { Device } from '../model';
import {
  cameraAt,
  cameraChanges,
  nearestAngles,
  sharesElevation,
  transformAt,
  transformChanges,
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

const MODES = { move: 'translate', turn: 'rotate', size: 'scale' } as const;
/** Length of an arrow on screen, in pixels, and at most as a share of the height of the picture. */
const HANDLE = 88;
const SHARE = 0.32;
const LAYER = 7;
const RAD = 180 / Math.PI;

type Drag =
  | { kind: 'handle' }
  | { kind: 'body'; plane: Plane; from: Vector3; start: Vector3 }
  | { kind: 'orbit' | 'shift' | 'look'; x: number; y: number };

/**
 * Hands on the 3D: arrows, rings and direct dragging for the selected object, and the camera itself
 * when the scene as a whole is selected. It draws over the finished picture of the engine and writes
 * through `scene-ops`, so that a drag and a number in the inspector always mean the same place.
 */
export class SceneTool {
  private readonly at: EngineInternals;
  private readonly controls: TransformControls;
  private readonly over = new ThreeScene();
  private readonly outline = new Outline();
  private readonly ray = new Raycaster();
  private readonly offFrame: () => void;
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
    this.controls.setColors(
      new Color(token('--vx-x', '#ff4d4d')).getHex(),
      new Color(token('--vx-y', '#7ac943')).getHex(),
      new Color(token('--vx-z', '#2b8cff')).getHex(),
      0xffffff,
    );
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
    this.controls.setMode(MODES[mode]);
    this.controls.setSpace(mode === 'move' ? 'world' : 'local');
    this.at.paint();
  }

  /** The page was zoomed. Handles keep their length on screen, so they are drawn again. */
  rescale() {
    this.at.paint();
  }

  /** Whether the press took hold of the object or one of its handles. */
  get grabbed() {
    return this.drag?.kind === 'handle' || this.drag?.kind === 'body';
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
  /** The object under the pointer. The stand-in of a scene without a model is not one. */
  private under(at: Vector2): string | null {
    const id = this.engine.pick(at.x, at.y);
    const scene = this.host.shown();
    return id === scene.id && !scene.model ? null : id;
  }

  hover(p: ToolPointer | null) {
    if (this.drag) return;
    const at = p && this.ndc(p);
    const before = `${this.controls.axis}${this.hovered}`;
    if (at && this.controls.object) this.controls.pointerHover(asPointer(at, -1));
    else this.controls.axis = null;
    const id = at && !this.controls.axis ? this.under(at) : null;
    this.hovered = id;
    this.host.cursor(
      !at
        ? null
        : this.controls.axis
          ? 'pointer'
          : id && id === this.selected
            ? 'move'
            : id
              ? 'pointer'
              : 'grab',
    );
    if (before !== `${this.controls.axis}${this.hovered}`) this.at.paint();
  }

  down(p: ToolPointer) {
    this.cancel();
    const at = this.ndc(p);
    if (this.selected) {
      const node = this.controls.object;
      if (node) {
        this.controls.pointerHover(asPointer(at, 0));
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
      this.controls.rotationSnap = fine ? 15 / RAD : null;
      this.controls.scaleSnap = fine ? 0.1 : null;
      this.controls.pointerMove(asPointer(this.ndc(p), -1));
      return;
    }
    if (drag.kind === 'body') return this.moveBody(drag, p);
    const r = this.rect();
    const [dx, dy] = [p.clientX - drag.x, p.clientY - drag.y];
    if (drag.kind === 'look') {
      this.engine.nudge(-dx * 0.4, dy * 0.25);
      [drag.x, drag.y] = [p.clientX, p.clientY];
      return;
    }
    const [scene, device, step] = [this.host.scene(), this.host.device(), this.host.step()];
    const view = cameraAt(scene, device, step);
    if (drag.kind === 'shift') {
      const [sx, sy] = this.shift();
      this.show(
        cameraChanges(scene, device, step, {
          shift: [sx + (dx / r.width) * 100, sy - (dy / r.height) * 100],
        }),
      );
    } else
      this.show(
        cameraChanges(scene, device, step, {
          azimuth: view.azimuth - dx * 0.4,
          ...(sharesElevation(scene, device) ? {} : { elevation: view.elevation + dy * 0.3 }),
        }),
      );
  }

  /** Where the picture stands before a drag. The document may leave that to the layout. */
  private from: [number, number] | null = null;
  private shift(): [number, number] {
    this.from ??= this.engine.view().shift;
    return this.from;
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
    this.changes = null;
    this.from = null;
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
    const [scene, device, step] = [this.host.scene(), this.host.device(), this.host.step()];
    const now = this.engine.view().distance;
    const distance = now * Math.exp(Math.max(-60, Math.min(60, deltaY)) * 0.004);
    this.host.type(
      `camera:${device}:${step}`,
      cameraChanges(scene, device, step, { distance: Math.max(0.3, Math.min(50, distance)) }),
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
    const stands = Math.abs(this.bottom(node) - this.at.stage.level) < 0.03;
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
  private grip(node: Object3D) {
    cancelAnimationFrame(this.release);
    this.at.hold(this.selected);
    const low = this.bottom(node);
    this.stood = Math.abs(low - this.at.stage.level) < 0.03 ? low : null;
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
    const grounds = [this.at.stage.level];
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
    this.at.paint();
  }
}

/** three.js wants the button along with the position. */
const asPointer = (at: Vector2, button: number) => ({ x: at.x, y: at.y, button }) as never;

/** A line around the silhouette of an object, also where something stands in front of it. */
class Outline {
  private readonly target = new WebGLRenderTarget(1, 1, { samples: 4 });
  private readonly mask = new MeshBasicMaterial({ side: DoubleSide, toneMapped: false });
  private readonly line = new ShaderMaterial({
    uniforms: {
      mask: { value: this.target.texture },
      reach: { value: new Vector2() },
      color: { value: new Vector3() },
      alpha: { value: 1 },
    },
    vertexShader: `
      varying vec2 at;
      void main() {
        at = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D mask;
      uniform vec2 reach;
      uniform vec3 color;
      uniform float alpha;
      varying vec2 at;
      void main() {
        float inside = texture2D(mask, at).r;
        float near = 0.0;
        for (int i = 0; i < 12; i++) {
          float a = float(i) * 0.5235988;
          near = max(near, texture2D(mask, at + vec2(cos(a), sin(a)) * reach).r);
        }
        gl_FragColor = vec4(color, max(0.0, near - inside) * alpha);
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  private readonly flat = new ThreeScene();
  private readonly eye = new Camera();
  private readonly size = new Vector2();
  private readonly clear = new Color();

  constructor() {
    const one = new BufferGeometry();
    // One triangle that covers the view
    one.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    one.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    const mesh = new Mesh(one, this.line);
    mesh.frustumCulled = false;
    this.flat.add(mesh);
  }

  set color(c: Color) {
    const { r, g, b } = c.clone().convertLinearToSRGB();
    (this.line.uniforms.color!.value as Vector3).set(r, g, b);
  }

  draw(
    renderer: WebGLRenderer,
    scene: ThreeScene,
    camera: PerspectiveCamera,
    node: Object3D,
    width: number,
    alpha: number,
  ) {
    const { x: w, y: h } = renderer.getDrawingBufferSize(this.size);
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
    const saved = {
      background: scene.background,
      override: scene.overrideMaterial,
      layers: camera.layers.mask,
      clearAlpha: renderer.getClearAlpha(),
    };
    renderer.getClearColor(this.clear);
    node.traverse((o) => o.layers.enable(LAYER));
    scene.background = null;
    scene.overrideMaterial = this.mask;
    camera.layers.set(LAYER);
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(this.clear, saved.clearAlpha);
    scene.background = saved.background;
    scene.overrideMaterial = saved.override;
    camera.layers.mask = saved.layers;
    node.traverse((o) => o.layers.disable(LAYER));

    const dot = renderer.getPixelRatio() * width;
    (this.line.uniforms.reach!.value as Vector2).set(dot / w, dot / h);
    this.line.uniforms.alpha!.value = alpha;
    renderer.autoClear = false;
    renderer.render(this.flat, this.eye);
    renderer.autoClear = true;
  }

  dispose() {
    this.target.dispose();
    this.mask.dispose();
    this.line.dispose();
    (this.flat.children[0] as Mesh).geometry.dispose();
  }
}
