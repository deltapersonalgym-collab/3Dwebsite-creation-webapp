/**
 * Rings for turning an object by hand, one per axis.
 *
 * They lie on the ball around the object, so they grow and shrink with it. The near half can always
 * be seen and taken; the far half is faint and hidden by the object. Lines keep their width in
 * pixels at every size. The studio draws them over the
 * finished picture of the engine; voxigon's own front page uses the same ones.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Raycaster,
  Plane,
  Scene as ThreeScene,
  ShaderMaterial,
  Vector2,
  Vector3,
  type Object3D,
  type PerspectiveCamera,
} from 'three';
import type { EngineInternals } from './engine';

export const AXES = ['x', 'y', 'z'] as const;
export type Axis = (typeof AXES)[number];
export type AxisColors = Record<Axis, string>;

/** Distance from the center to a ring on screen: at least this many pixels … */
const LEAST = 72;
/** … and at most this share of the height of the picture. */
const MOST = 0.47;
/** Slightly outside the surface, so that a ball does not cut into its own rings. */
const CLEAR = 1.004;
const WIDTH = { rest: 1.75, active: 2.75 };
const FAR = 0.16;
const POINTS = 256;
const LAYER = 6;
const TURN = Math.PI * 2;

/** The two directions that span a ring, by its axis. Turning is positive from the first to the second. */
const PLANES: Record<Axis, [Vector3, Vector3]> = {
  x: [new Vector3(0, 1, 0), new Vector3(0, 0, 1)],
  y: [new Vector3(0, 0, 1), new Vector3(1, 0, 0)],
  z: [new Vector3(1, 0, 0), new Vector3(0, 1, 0)],
};

/**
 * World units from the center to the rings. Built-in objects and models fit a ball of radius 1
 * around the point they turn about, so the scale of the object is the radius of that ball.
 */
export function ringRadius(scale: number, height: number, perPixel: number): number {
  return Math.min(MOST * height * perPixel, Math.max(LEAST * perPixel, scale * CLEAR));
}

/** Where the rings of a node are in the world. */
export interface Place {
  center: Vector3;
  turned: Quaternion;
  radius: number;
}

/** A point of a ring in the world. */
export function onRing(place: Place, axis: Axis, angle: number, out = new Vector3()): Vector3 {
  const [u, v] = PLANES[axis];
  return out
    .copy(u)
    .multiplyScalar(Math.cos(angle))
    .addScaledVector(v, Math.sin(angle))
    .applyQuaternion(place.turned)
    .multiplyScalar(place.radius)
    .add(place.center);
}

const a = new Vector3();
const b = new Vector3();
/** Whether a point of the ball around the object looks at the viewer. */
function faces(p: Vector3, place: Place, camera: PerspectiveCamera): boolean {
  a.copy(p).sub(place.center);
  b.copy(camera.position).sub(p);
  return a.dot(b) >= 0;
}

const toPixels = (p: Vector3, camera: PerspectiveCamera, view: Vector2) => {
  const q = p.clone().project(camera);
  return new Vector2(((q.x + 1) / 2) * view.x, ((1 - q.y) / 2) * view.y);
};

/** The ring under a point of the picture (CSS pixels from its upper left corner). */
export function ringAt(
  at: Vector2,
  place: Place,
  camera: PerspectiveCamera,
  view: Vector2,
  reach: number,
): { axis: Axis; angle: number } | null {
  let best: { axis: Axis; angle: number } | null = null;
  let least = reach;
  const steps = 120;
  const p = new Vector3();
  for (const axis of AXES) {
    let before: { at: Vector2; angle: number } | null = null;
    for (let i = 0; i <= steps; i++) {
      const angle = (i / steps) * TURN;
      if (!faces(onRing(place, axis, angle, p), place, camera)) {
        before = null;
        continue;
      }
      const here = toPixels(p, camera, view);
      if (before) {
        const way = here.clone().sub(before.at);
        const long = way.lengthSq();
        const t = long ? Math.min(1, Math.max(0, at.clone().sub(before.at).dot(way) / long)) : 0;
        const away = before.at.clone().addScaledVector(way, t).distanceTo(at);
        if (away < least) {
          least = away;
          best = { axis, angle: before.angle + (angle - before.angle) * t };
        }
      }
      before = { at: here, angle };
    }
  }
  return best;
}

/**
 * A hold on a ring. The place that was taken stays under the pointer: a ring seen from the front is
 * led around its center, and one seen from the side is pulled along its line, as fast as the near
 * side of the object passes by.
 */
export class Hold {
  readonly axis: Vector3;
  /** Radians since the ring was taken. */
  angle = 0;
  private readonly ray = new Raycaster();
  private readonly plane: Plane | null;
  private readonly along = new Vector2();
  private readonly from: Vector2;
  private last = 0;

  constructor(
    at: Vector2,
    private readonly ring: { axis: Axis; angle: number },
    private readonly place: Place,
    private readonly camera: PerspectiveCamera,
    private readonly view: Vector2,
  ) {
    const [u, v] = PLANES[ring.axis];
    this.axis = u.clone().cross(v).applyQuaternion(place.turned);
    this.from = at.clone();
    const eye = camera.position.clone().sub(place.center).normalize();
    const open = Math.abs(this.axis.dot(eye));
    this.plane =
      open > 0.5 ? new Plane().setFromNormalAndCoplanarPoint(this.axis, place.center) : null;
    if (this.plane) this.last = this.around(at) ?? ring.angle;
    else {
      // How the taken place moves on screen, with the length of the fastest one on the ring
      const step = 0.02;
      const speed = (angle: number) =>
        toPixels(onRing(place, ring.axis, angle + step), camera, view).sub(
          toPixels(onRing(place, ring.axis, angle - step), camera, view),
        );
      const here = speed(ring.angle);
      let most = 0;
      for (let i = 0; i < 24; i++) most = Math.max(most, speed((i / 24) * TURN).length());
      this.along
        .copy(here)
        .normalize()
        .multiplyScalar((2 * step) / Math.max(most, 1e-6));
    }
  }

  /** Angle of the pointer on the plane of the ring. */
  private around(at: Vector2): number | null {
    const ndc = new Vector2((at.x / this.view.x) * 2 - 1, 1 - (at.y / this.view.y) * 2);
    this.ray.setFromCamera(ndc, this.camera);
    const hit = this.plane && this.ray.ray.intersectPlane(this.plane, new Vector3());
    if (!hit) return null;
    hit.sub(this.place.center).applyQuaternion(this.place.turned.clone().invert());
    const [u, v] = PLANES[this.ring.axis];
    return Math.atan2(hit.dot(v), hit.dot(u));
  }

  move(at: Vector2): number {
    if (!this.plane) {
      this.angle = at.clone().sub(this.from).dot(this.along);
      return this.angle;
    }
    const now = this.around(at);
    if (now !== null) {
      // More than half a turn between two events is a step over the seam at 180 degrees
      const by = now - this.last;
      this.angle += by - TURN * Math.round(by / TURN);
      this.last = now;
    }
    return this.angle;
  }
}

/** How a node stands once it was turned about an axis of the world. */
export function turned(
  node: Object3D,
  before: Quaternion,
  axis: Vector3,
  angle: number,
  out = new Quaternion(),
): Quaternion {
  const parent = node.parent?.getWorldQuaternion(new Quaternion()) ?? new Quaternion();
  return out
    .copy(parent)
    .invert()
    .multiply(new Quaternion().setFromAxisAngle(axis, angle))
    .multiply(before);
}

/** The line of a unit circle: x and y are the point, z is the side of the line. */
function circle(): BufferGeometry {
  const at: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= POINTS; i++) {
    const t = (i / POINTS) * TURN;
    at.push(Math.cos(t), Math.sin(t), -1, Math.cos(t), Math.sin(t), 1);
    if (i < POINTS) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  g.setIndex(index);
  return g;
}

const vertexShader = `
  uniform vec3 center;
  uniform vec3 u;
  uniform vec3 v;
  uniform float radius;
  uniform vec2 view;
  uniform float width;
  varying float off;
  varying float front;
  vec3 at(vec2 p) { return center + (u * p.x + v * p.y) * radius; }
  void main() {
    vec2 p = position.xy;
    vec3 here = at(p);
    vec4 now = projectionMatrix * viewMatrix * vec4(here, 1.0);
    vec4 next = projectionMatrix * viewMatrix * vec4(at(p + vec2(-p.y, p.x) * 0.004), 1.0);
    vec2 way = (next.xy / next.w - now.xy / now.w) * view;
    way = way / max(length(way), 1e-6);
    float half_ = width * 0.5 + 1.0;
    off = position.z * half_;
    front = dot(normalize(here - center), normalize(cameraPosition - here));
    now.xy += vec2(-way.y, way.x) * position.z * half_ / view * 2.0 * now.w;
    gl_Position = now;
  }`;
const fragmentShader = `
  uniform vec3 color;
  uniform float width;
  uniform float alpha;
  uniform float side;
  varying float off;
  varying float front;
  void main() {
    float line = clamp(width * 0.5 + 0.5 - abs(off), 0.0, 1.0);
    gl_FragColor = vec4(color, line * alpha * smoothstep(-0.04, 0.04, front * side));
  }`;

/** Colors are given as they appear on screen; the shader writes them unchanged. */
const seen = (css: string) => {
  const { r, g, b } = new Color(css).convertLinearToSRGB();
  return new Vector3(r, g, b);
};

const WHITE = new Vector3(1, 1, 1);
const BLACK = new Vector3(0, 0, 0);
/** What stands out against the backdrop: marks the ring in use. Null where the page shows through. */
function inkOn(background: unknown): Vector3 | null {
  if (!(background instanceof Color)) return null;
  const { r, g, b } = background;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.18 ? WHITE : BLACK;
}

interface Ring {
  color: Vector3;
  /** Shared by both halves. */
  uniforms: {
    center: { value: Vector3 };
    u: { value: Vector3 };
    v: { value: Vector3 };
    radius: { value: number };
    view: { value: Vector2 };
    width: { value: number };
    color: { value: Vector3 };
  };
  near: { mesh: Mesh; material: ShaderMaterial };
  far: { mesh: Mesh; material: ShaderMaterial };
}

export class Rings {
  /** The ring under the pointer or in the hand. */
  active: Axis | null = null;
  /** A ring is in the hand: the other two step back. */
  held = false;
  /** 0 to 1, for fading all of it. */
  opacity = 1;
  readonly place: Place = { center: new Vector3(), turned: new Quaternion(), radius: 1 };

  private readonly over = new ThreeScene();
  private readonly line = circle();
  private readonly solid = new MeshBasicMaterial({ colorWrite: false });
  private readonly rings: Record<Axis, Ring>;
  private readonly size = new Vector2();
  private readonly scale = new Vector3();

  constructor(
    private readonly at: EngineInternals,
    colors: AxisColors,
  ) {
    const ring = (axis: Axis): Ring => {
      const uniforms = {
        center: { value: this.place.center },
        u: { value: new Vector3() },
        v: { value: new Vector3() },
        radius: { value: 1 },
        view: { value: new Vector2(1, 1) },
        width: { value: 1 },
        color: { value: new Vector3() },
      };
      const half = (near: boolean) => {
        const material = new ShaderMaterial({
          uniforms: { ...uniforms, alpha: { value: 1 }, side: { value: near ? 1 : -1 } },
          vertexShader,
          fragmentShader,
          transparent: true,
          depthTest: !near,
          depthWrite: false,
          side: DoubleSide,
        });
        const mesh = new Mesh(this.line, material);
        mesh.frustumCulled = false;
        this.over.add(mesh);
        return { mesh, material };
      };
      return { color: seen(colors[axis]), uniforms, near: half(true), far: half(false) };
    };
    this.rings = { x: ring('x'), y: ring('y'), z: ring('z') };
  }

  /** Size of the picture on screen, in CSS pixels, however far the page is zoomed. */
  private view(): Vector2 {
    const { width, height } = this.at.renderer.domElement.getBoundingClientRect();
    return new Vector2(width || 1, height || 1);
  }

  /** Puts the rings around a node as it stands now. */
  private around(node: Object3D, height: number) {
    const { camera } = this.at;
    const { place } = this;
    node.updateWorldMatrix(true, false);
    node.matrixWorld.decompose(place.center, place.turned, this.scale);
    const depth = -a.copy(place.center).applyMatrix4(camera.matrixWorldInverse).z;
    // The projection also knows when the picture shows only a part of the view
    const perPixel = (2 * depth) / (camera.projectionMatrix.elements[5]! * height);
    const scale = Math.max(...this.scale.toArray().map(Math.abs));
    place.radius = ringRadius(scale, height, perPixel);
  }

  /** The ring under a point of the picture (CSS pixels on screen from its upper left corner). */
  pick(x: number, y: number, reach: number) {
    return ringAt(new Vector2(x, y), this.place, this.at.camera, this.view(), reach);
  }

  hold(x: number, y: number, ring: { axis: Axis; angle: number }): Hold {
    const { center, turned: q, radius } = this.place;
    const place = { center: center.clone(), turned: q.clone(), radius };
    return new Hold(new Vector2(x, y), ring, place, this.at.camera, this.view());
  }

  /** Draws over the finished picture. */
  draw(node: Object3D) {
    const { renderer, camera, scene } = this.at;
    const { y: height } = this.view();
    this.around(node, height);
    renderer.getDrawingBufferSize(this.size);
    const dot = this.size.y / height;
    const ink = inkOn(scene.background);
    for (const axis of AXES) {
      const { uniforms, color, near, far } = this.rings[axis];
      const [u, v] = PLANES[axis];
      const active = this.active === axis;
      uniforms.u.value.copy(u).applyQuaternion(this.place.turned);
      uniforms.v.value.copy(v).applyQuaternion(this.place.turned);
      uniforms.radius.value = this.place.radius;
      uniforms.view.value.copy(this.size);
      uniforms.width.value = (active ? WIDTH.active : WIDTH.rest) * dot;
      uniforms.color.value.copy((active && ink) || color);
      const alpha = this.opacity * (this.held && !active ? 0.3 : 1);
      near.material.uniforms.alpha!.value = alpha;
      far.material.uniforms.alpha!.value = alpha * FAR;
      // The far halves first, and what is being used on top
      near.mesh.renderOrder = active ? 2 : 1;
    }

    // The object alone, invisible, so that it hides the far side of its rings
    const saved = {
      background: scene.background,
      override: scene.overrideMaterial,
      layers: camera.layers.mask,
      shadows: renderer.shadowMap.autoUpdate,
    };
    renderer.autoClear = false;
    renderer.clearDepth();
    node.traverse((o) => o.layers.enable(LAYER));
    scene.background = null;
    scene.overrideMaterial = this.solid;
    camera.layers.set(LAYER);
    renderer.shadowMap.autoUpdate = false;
    renderer.render(scene, camera);
    renderer.shadowMap.autoUpdate = saved.shadows;
    scene.background = saved.background;
    scene.overrideMaterial = saved.override;
    camera.layers.mask = saved.layers;
    node.traverse((o) => o.layers.disable(LAYER));

    renderer.render(this.over, camera);
    renderer.autoClear = true;
  }

  dispose() {
    this.line.dispose();
    this.solid.dispose();
    for (const { near, far } of Object.values(this.rings))
      for (const { material } of [near, far]) material.dispose();
  }
}
