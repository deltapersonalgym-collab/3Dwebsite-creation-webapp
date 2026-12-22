/**
 * Turns the solid of the front page by hand: by its rings, which are the ones of the studio, or by
 * dragging beside them. It works on any engine that shows the solid. On small screens that is the one
 * of the page, on large ones the one of the studio behind the first view.
 */
import { Quaternion, Vector2, Vector3, type Object3D } from 'three';
import type { EngineInternals, SceneEngine } from '@/site-renderer/scene/engine';
import { turned, type Axis, type Hold } from '@/site-renderer/scene/rings';
import { turnMarks } from '../turn-marks';

const DEGREES = 180 / Math.PI;
/** How far from a ring it can still be taken, in pixels. */
const REACH = { mouse: 9, touch: 24 };
/** Seconds after which a pushed solid has lost most of its speed. */
const GLIDE = 0.4;
/** Length of the one movement that nobody asked for, in seconds. */
const OPENING = 3.6;

export type Turned = [number, number, number];
export interface TurnHost {
  /** Lies over the picture of the engine and takes the presses. */
  area: HTMLElement;
  /** Whether a press on this element is meant for the solid. */
  free(on: Element): boolean;
  /** The object to turn. */
  id: string;
  /** Called when it has come to rest. Angles in degrees. True: the engine will be told, let go of it. */
  done?: (rotation: Turned) => boolean;
}

type Drag =
  | { kind: 'ring'; hold: Hold; start: Quaternion }
  | { kind: 'free'; x: number; y: number; at: number };

export class TurnTool {
  private readonly at: EngineInternals;
  private readonly marks: ReturnType<typeof turnMarks>;
  private readonly off = new AbortController();
  private readonly offFrame: () => void;
  private drag: Drag | null = null;
  /** Radians per second about the axes of the screen: upright, and from side to side. */
  private readonly speed = new Vector2();
  private frame = 0;
  private on = true;
  /** Where the solid stood before it began to turn by itself. */
  private opening: { start: Quaternion; ended(): void } | null = null;

  constructor(
    readonly engine: SceneEngine,
    private readonly host: TurnHost,
  ) {
    this.at = engine.internals();
    this.marks = turnMarks(this.at);
    this.offFrame = this.at.onFrame(() => {
      const node = this.node();
      if (this.on && node) this.marks.draw(node);
    });
    const { area } = host;
    const listen = <K extends keyof HTMLElementEventMap>(
      name: K,
      run: (e: HTMLElementEventMap[K]) => void,
    ) => area.addEventListener(name, run, { capture: true, signal: this.off.signal });
    listen('pointerdown', (e) => this.down(e));
    listen('pointermove', (e) => this.move(e));
    listen('pointerup', (e) => this.up(e));
    listen('pointercancel', (e) => this.up(e));
    area.addEventListener('pointerleave', () => this.hover(null), { signal: this.off.signal });
    this.at.paint();
  }

  /** While it is off, nothing is drawn and no press is taken. */
  set enabled(on: boolean) {
    if (this.on === on) return;
    this.on = on;
    if (!on) this.rest();
    this.at.paint();
  }

  /** The picture has another size on screen. Lines keep their width, so they are drawn again. */
  repaint() {
    if (this.on) this.at.paint();
  }

  dispose() {
    this.rest();
    this.off.abort();
    this.offFrame();
    this.host.area.style.cursor = '';
    this.at.hold(null);
    this.marks.dispose();
  }

  /**
   * One turn about its own axis, which ends where it began. The promise ends with it, whatever
   * ended it.
   */
  play(): Promise<void> {
    const node = this.drag ? null : this.take();
    if (!node) return Promise.resolve();
    const start = node.quaternion.clone();
    const by = new Quaternion();
    const up = new Vector3(0, 1, 0);
    let from = 0;
    return new Promise((ended) => {
      this.opening = { start, ended };
      this.light('y');
      this.run((now) => {
        from ||= now;
        const t = Math.min(1, (now - from) / 1000 / OPENING);
        // Slow at both ends, longer at the second
        const eased = 1 - (1 - t ** 1.6) ** 3;
        node.quaternion.copy(start).multiply(by.setFromAxisAngle(up, eased * Math.PI * 2));
        if (t >= 1) this.endOpening(true);
        return t < 1;
      });
    });
  }

  /* ---- the solid ---- */

  private node(): Object3D | null {
    const node = this.at.node(this.host.id);
    return node?.visible && node.parent ? node : null;
  }
  /** Keeps the engine from putting it back. */
  private take(): Object3D | null {
    this.stop();
    const node = this.node();
    if (node) this.at.hold(this.host.id);
    return node;
  }
  private give(node: Object3D) {
    const { x, y, z } = node.rotation;
    if (this.host.done?.([x * DEGREES, y * DEGREES, z * DEGREES])) this.release();
  }
  /** What has been told to the engine needs two frames to get there. */
  private release() {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!this.drag && !this.frame) this.at.hold(null);
      }),
    );
  }
  /** Nothing has been changed by it, so there is nothing to tell. */
  private endOpening(back: boolean) {
    const { opening } = this;
    if (!opening) return;
    this.opening = null;
    const node = this.node();
    if (back && node) {
      node.quaternion.copy(opening.start);
      this.light(null);
      this.at.hold(null);
    }
    opening.ended();
  }
  private turn(node: Object3D, axis: Vector3, angle: number) {
    turned(node, node.getWorldQuaternion(new Quaternion()), axis, angle, node.quaternion);
  }
  /** Follows the pointer: what is under it stays under it. */
  private roll(node: Object3D, right: number, down: number) {
    const { matrixWorld } = this.at.camera;
    this.turn(node, new Vector3().setFromMatrixColumn(matrixWorld, 1), right);
    this.turn(node, new Vector3().setFromMatrixColumn(matrixWorld, 0), down);
  }

  /* ---- movement by itself ---- */

  private run(step: (now: number) => boolean) {
    this.stop();
    const next = (now: number) => {
      this.frame = 0;
      const more = step(now);
      this.at.paint();
      if (more) this.frame = requestAnimationFrame(next);
    };
    this.frame = requestAnimationFrame(next);
  }
  private stop() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
  /** Ends whatever is under way and hands the solid over as it stands. */
  private rest() {
    const moving = !!this.frame || !!this.drag;
    this.stop();
    this.drag = null;
    this.marks.rings.held = false;
    this.light(null);
    const node = this.node();
    if (this.opening) this.endOpening(true);
    else if (moving && node) this.give(node);
  }
  private glide(node: Object3D) {
    let last = performance.now();
    this.run((now) => {
      const dt = Math.min(0.05, Math.max(0, now - last) / 1000);
      last = now;
      this.roll(node, this.speed.x * dt, this.speed.y * dt);
      this.speed.multiplyScalar(Math.exp(-dt / GLIDE));
      if (this.speed.length() > 0.03) return true;
      this.give(node);
      return false;
    });
  }

  /* ---- pointer ---- */

  private light(axis: Axis | null) {
    if (this.marks.rings.active === axis) return;
    this.marks.rings.active = axis;
    this.at.paint();
  }
  private pixels(e: { clientX: number; clientY: number }): [number, number, number] {
    const r = this.at.renderer.domElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top, r.height || 1];
  }
  private ring(e: PointerEvent) {
    const [x, y] = this.pixels(e);
    const reach = e.pointerType === 'touch' ? REACH.touch : REACH.mouse;
    return this.marks.rings.pick(x, y, reach);
  }
  private hover(e: PointerEvent | null) {
    if (this.drag || this.frame) return;
    const over = !!e && this.host.free(e.target as Element) && !!this.node();
    const ring = over ? this.ring(e) : null;
    this.light(ring?.axis ?? null);
    const r = this.at.renderer.domElement.getBoundingClientRect();
    const solid =
      over &&
      !ring &&
      this.engine.pick(
        ((e.clientX - r.left) / r.width) * 2 - 1,
        1 - ((e.clientY - r.top) / r.height) * 2,
      ) === this.host.id;
    this.host.area.style.cursor = ring || solid ? 'grab' : '';
  }

  private down(e: PointerEvent) {
    if (!this.on || e.button !== 0 || !e.isPrimary || !this.host.free(e.target as Element)) return;
    const node = this.take();
    if (!node) return;
    // The view of the page would turn as well
    e.stopPropagation();
    this.endOpening(false);
    const ring = this.ring(e);
    this.speed.set(0, 0);
    if (ring) {
      const [x, y] = this.pixels(e);
      this.marks.rings.held = true;
      this.light(ring.axis);
      this.drag = {
        kind: 'ring',
        hold: this.marks.rings.hold(x, y, ring),
        start: node.getWorldQuaternion(new Quaternion()),
      };
    } else {
      this.light(null);
      this.drag = { kind: 'free', x: e.clientX, y: e.clientY, at: e.timeStamp };
    }
    this.host.area.setPointerCapture(e.pointerId);
    this.host.area.style.cursor = 'grabbing';
    this.at.paint();
  }

  private move(e: PointerEvent) {
    const { drag } = this;
    if (!drag) {
      if (this.on && e.pointerType !== 'touch') this.hover(e);
      return;
    }
    const node = this.node();
    if (!node || !e.isPrimary) return;
    const [x, y, height] = this.pixels(e);
    if (drag.kind === 'ring') {
      let angle = drag.hold.move(new Vector2(x, y));
      const step = 15 / DEGREES;
      if (e.shiftKey) angle = Math.round(angle / step) * step;
      turned(node, drag.start, drag.hold.axis, angle, node.quaternion);
    } else {
      // Half a turn for the height of the picture
      const right = ((e.clientX - drag.x) / height) * Math.PI;
      const down = ((e.clientY - drag.y) / height) * Math.PI;
      const dt = Math.max(1, e.timeStamp - drag.at) / 1000;
      this.speed.multiplyScalar(0.6).add(new Vector2(right / dt, down / dt).multiplyScalar(0.4));
      this.roll(node, right, down);
      Object.assign(drag, { x: e.clientX, y: e.clientY, at: e.timeStamp });
    }
    this.at.paint();
  }

  private up(e: PointerEvent) {
    const { drag } = this;
    if (!drag || !e.isPrimary) return;
    this.drag = null;
    this.marks.rings.held = false;
    this.light(null);
    this.host.area.style.cursor = '';
    this.at.paint();
    const node = this.node();
    if (!node) return;
    const pushed = drag.kind === 'free' && e.type === 'pointerup' && e.timeStamp - drag.at < 80;
    if (pushed && this.speed.length() > 0.2) {
      this.speed.clampLength(0, 12);
      this.glide(node);
    } else this.give(node);
  }
}
