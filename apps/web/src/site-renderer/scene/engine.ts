/**
 * Draws one 3D scene (three.js). SceneBlock loads it when a scene comes near the screen.
 *
 * The document holds parameters only; nothing in it is executed. Three presets share this engine:
 *   product_turntable  the subject turns; dragging and arrow keys change the angle
 *   scroll_explainer   camera and objects travel between the steps
 *   spatial_exhibit    a room with a plinth; the camera circles, points of interest lie on top
 *
 * Frames are drawn only while something moves. Resolution drops while frames are slow and returns to
 * full as soon as the picture rests.
 */
import {
  OBJECT_CATALOG,
  openingOf,
  type ObjectTransform,
  type Scene,
  type SceneMaterial,
  type SceneObject,
} from '@mirai/site-schema';
import {
  AnimationMixer,
  Box3,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  Scene as ThreeScene,
  Sphere,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  type AnimationAction,
  type AnimationClip,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import type { EarlyModels } from './ahead';
import { assetKey } from './assets';
import type { BuiltObject, SurfaceRole } from './catalog';
import type { Shifts } from './compose';
import { Lighting } from './environment';
import { drawsInSoftware, forcedQuality } from './graphics';
import { AssetLoader, disposeTree } from './loader';
import { accentOf, catalogMaterial, createMaterial, type Quality } from './materials';
import { Stage } from './stage';
import {
  acrossOf,
  autoShift,
  ownShift,
  PHONE_ASPECT,
  PHONE_WIDTH,
  shareOf,
  TALLEST,
} from './stills';

export interface EngineSettings {
  scene: Scene;
  /** Phone composition and quality. See `isNarrow` in SceneBlock.tsx. */
  narrow: boolean;
  /** Continuous motion is allowed (reduced motion, pause and per-device settings applied). */
  motion: boolean;
  colors: { primary: string; surface: string; text: string };
  /** Delivery URL of the main model. */
  modelUrl: string | null;
  /** Delivery URLs of everything the objects use, by assetKey(). */
  assets?: Record<string, string>;
  /** Where the subject goes when the document leaves it open. */
  shifts?: Shifts;
  /**
   * Studio only: someone is working on the scene. Everything stands at its authored place, seen from
   * the authored camera, and changes show at once.
   */
  still?: boolean;
}

export interface HotspotPosition {
  id: string;
  x: number;
  y: number;
  visible: boolean;
}

export interface EngineInfo {
  rpm: number;
  animation: string | null;
  triangles: number;
  usingModel: boolean;
}

export interface EngineView {
  azimuth: number;
  elevation: number;
  distance: number;
  /** Where the picture stands, in percent of the view from its middle. */
  shift: [number, number];
  /** Share of the view's height that 100% of a shift in the document are. */
  rise: number;
}

/** For the studio: the live scene graph, so that handles can sit on the real objects. */
export interface EngineInternals {
  scene: ThreeScene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  stage: Stage;
  /** Node carrying the authored transform. The scene's own ID stands for the main model. */
  node(id: string): Object3D | null;
  /**
   * Leaves a node to whoever drags it. The floor stays where it is meanwhile, although the object
   * may be the one it was fitted to.
   */
  hold(id: string | null): void;
  /** Draws again although nothing in the scene changed. */
  paint(): void;
  redraw(): void;
  onFrame(cb: () => void): () => void;
}

export interface SceneEngine {
  update(settings: EngineSettings): void;
  /** Goes to a step. Fractions lie between two steps (scroll-linked stories). */
  setStep(position: number): void;
  nudge(yawDeg: number, pitchDeg: number): void;
  /** End of a drag: the view glides to a stop. Speeds in degrees per second. */
  release(yawSpeed: number, pitchSpeed: number): void;
  /** Pointer position in the view, -1 to 1, for objects and lights that follow it. */
  point(x: number, y: number): void;
  resize(): void;
  setVisible(visible: boolean): void;
  info(): EngineInfo;
  view(): EngineView;
  resetView(): void;
  /** ID of the object under a point of the view (-1 to 1). */
  pick(x: number, y: number): string | null;
  /** The current view as a picture. `over` may draw on it before it is taken. */
  capture(width: number, height: number, frame?: Frame, over?: () => void): Promise<Blob | null>;
  internals(): EngineInternals;
  dispose(): void;
}

/** Lets a picture show more around the subject than a view does. */
export interface Frame {
  /** Pixels for the height that the camera's angle covers. */
  unit: number;
  /** Proportions of the view that the picture stands for. */
  aspect: number;
  /** Where the subject is between the upper edge (0) and the lower one (1). */
  rise: number;
}

export interface EngineCallbacks {
  onInfo?(info: EngineInfo): void;
  onHotspots?(positions: HotspotPosition[]): void;
  onModelError?(error: unknown): void;
  /**
   * Everything the first settings asked for has been loaded and drawn (or failed). Comes again when the
   * browser has given back the graphics context that it took away.
   */
  onReady?(): void;
  /** The browser took the graphics context away, and has not given it back so far. */
  onLost?(): void;
  /** A file of the scene could not be loaded, and something else stands in its place. */
  onMissing?(): void;
}

const DEG = Math.PI / 180;
const PIXEL_RATIO: Record<Quality, number> = { low: 1, medium: 1.5, high: 2 };
/** Where something stands, and how far it is open. */
type Standing = ObjectTransform & { open: number };
const REST: Standing = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], open: 0 };
/** How far the lights lean when the pointer is at the edge of the view, in degrees. */
const LEAN = { right: 42, up: 16 };
const PLINTH_TOP = -0.2;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);

/** Centers a model and scales it to radius 1, so that camera values mean the same for every file. */
function normalize(obj: Object3D): Group {
  const sphere = new Box3().setFromObject(obj).getBoundingSphere(new Sphere());
  const wrap = new Group();
  obj.position.sub(sphere.center);
  wrap.add(obj);
  wrap.scale.setScalar(sphere.radius > 0 ? 1 / sphere.radius : 1);
  return wrap;
}

function countTriangles(root: Object3D): number {
  let n = 0;
  root.traverse((o) => {
    if (o instanceof Mesh)
      n += Math.floor(
        (o.geometry.index ? o.geometry.index.count : (o.geometry.attributes.position?.count ?? 0)) /
          3,
      );
  });
  return n;
}

/** Position, rotation (degrees), scale and opening in one row, so that all of it blends in one go. */
type Pose = [number, number, number, number, number, number, number, number, number, number];
const flat = (t: Standing): Pose => [...t.position, ...t.rotation, ...t.scale, t.open] as Pose;

/** One thing in the scene: the main model or an object. */
class Node {
  /** Carries the authored transform. Handles in the studio attach here. */
  readonly root = new Group();
  /** Carries continuous motion, so that it never leaks into the authored transform. */
  readonly inner = new Group();
  source = '';
  content: Object3D | null = null;
  built: BuiltObject | null = null;
  shared = false;
  triangles = 0;
  mixer: AnimationMixer | null = null;
  clips: AnimationClip[] = [];
  action: AnimationAction | null = null;
  look = '';
  picture = '';
  own: Material[] = [];
  original = new Map<Mesh, Material | Material[]>();
  token = 0;
  pose: Pose = flat(REST);

  constructor(readonly id: string) {
    this.root.userData.voxigonId = id;
    this.root.add(this.inner);
  }

  show(content: Object3D | null, source: string, built: BuiltObject | null, shared: boolean) {
    this.clear();
    this.content = content;
    this.source = source;
    this.built = built;
    this.shared = shared;
    built?.open?.(this.pose[9]);
    if (content) {
      this.inner.add(content);
      this.triangles = countTriangles(content);
    }
  }

  clear() {
    this.action?.stop();
    this.action = null;
    this.mixer = null;
    this.clips = [];
    this.original.clear();
    if (this.content) {
      this.inner.remove(this.content);
      // Loaded files belong to the loader; built objects belong to the node
      if (!this.shared) disposeTree(this.content);
    }
    this.own.forEach((m) => m.dispose());
    this.own = [];
    this.content = null;
    this.triangles = 0;
    this.look = '';
    this.picture = '';
  }

  apply(p: Pose) {
    if (p[9] !== this.pose[9]) this.built?.open?.(p[9]);
    this.pose = p;
    this.root.position.set(p[0], p[1], p[2]);
    this.root.rotation.set(p[3] * DEG, p[4] * DEG, p[5] * DEG);
    this.root.scale.set(p[6], p[7], p[8]);
  }
}

/** Lets the browser answer the reader before the next piece of work. */
export const breath = () => new Promise<void>((ok) => setTimeout(ok));

/** `early`: models that the page has asked for already. */
export function createEngine(
  host: HTMLElement,
  initial: EngineSettings,
  callbacks: EngineCallbacks = {},
  early?: EarlyModels,
): SceneEngine {
  let settings = initial;
  let disposed = false;

  const renderer = new WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: initial.narrow ? 'default' : 'high-performance',
  });
  renderer.toneMapping = NeutralToneMapping;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.shadowMap.type = PCFShadowMap;
  // Asking for errors waits for the compiler
  if (process.env.NODE_ENV === 'production') renderer.debug.checkShaderErrors = false;
  const canvas = renderer.domElement;
  canvas.className = 'site-scene__canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.prepend(canvas);

  const slow = drawsInSoftware(renderer.getContext());
  const forced = forcedQuality() as Quality | undefined;
  const quality = (): Quality => {
    if (forced && forced in PIXEL_RATIO) return forced;
    if (slow) return 'low';
    return settings.narrow ? (settings.scene.mobile?.quality ?? 'medium') : 'high';
  };

  const scene3 = new ThreeScene();
  const camera = new PerspectiveCamera(settings.scene.camera.fov, 1, 0.05, 100);
  const lighting = new Lighting(renderer);
  const stage = new Stage(renderer, scene3, lighting.key);
  const turntable = new Group();
  scene3.add(turntable, stage.root, lighting.key, lighting.key.target);
  const loader = new AssetLoader(renderer, early);

  const main = new Node(settings.scene.id);
  turntable.add(main.root);
  const objects = new Map<string, Node>();
  let plinth: Node | null = null;
  let usingModel = false;
  let look = '';

  /* ---- view ---- */

  type View = {
    azimuth: number;
    elevation: number;
    distance: number;
    tx: number;
    ty: number;
    tz: number;
    sx: number;
    sy: number;
  };
  const VIEW_KEYS = ['azimuth', 'elevation', 'distance', 'tx', 'ty', 'tz', 'sx', 'sy'] as const;
  const user = { yaw: 0, pitch: 0, vy: 0, vp: 0, at: 0 };
  let position = 0;
  /** Angle travelled by the circling camera. Kept apart so that changing a setting never jumps back. */
  let orbit = 0;
  let stepping = false;
  /** The scene has just been taken up for editing and glides to its authored place. */
  let halting = false;
  let held: string | null = null;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  /** Whether what follows the pointer is still on its way. */
  const trailing = () =>
    Math.abs(pointer.tx - pointer.x) + Math.abs(pointer.ty - pointer.y) > 0.0005;

  const steps = () =>
    settings.scene.preset === 'scroll_explainer' ? (settings.scene.steps ?? []) : [];

  function viewAt(p: number): View {
    const s = settings.scene;
    const m = settings.narrow ? s.mobile : undefined;
    const shiftOf = (i: number): [number, number] => {
      const [x, y] = ownShift(s, settings.narrow, i);
      if (room) return [x, 50 - 100 * (room.top + room.height / 2) + y * room.height];
      const [left, up] = autoShift(settings.shifts, settings.narrow, i);
      return [left + x, up + y];
    };
    const list = steps();
    if (list.length) {
      const i = Math.max(0, Math.min(list.length - 1, Math.floor(p)));
      const j = Math.min(list.length - 1, i + 1);
      const a = list[i]!.camera;
      const b = list[j]!.camera;
      const t = ease(Math.max(0, Math.min(1, p - i)));
      const [ta, tb] = [a.target ?? [0, 0, 0], b.target ?? [0, 0, 0]];
      const [sa, sb] = [shiftOf(i), shiftOf(j)];
      return {
        azimuth: mix(a.azimuth, b.azimuth, t),
        elevation: mix(a.elevation, b.elevation, t),
        distance: mix(a.distance, b.distance, t),
        tx: mix(ta[0]!, tb[0]!, t),
        ty: mix(ta[1]!, tb[1]!, t),
        tz: mix(ta[2]!, tb[2]!, t),
        sx: mix(sa[0], sb[0], t),
        sy: mix(sa[1], sb[1], t),
      };
    }
    const distance = m?.distance ?? s.camera.distance;
    const [sx, sy] = shiftOf(0);
    return {
      azimuth: (m?.azimuth ?? s.camera.azimuth ?? 25) + orbit,
      elevation: Math.atan2(s.camera.height, distance) / DEG,
      distance,
      tx: 0,
      ty: s.preset === 'spatial_exhibit' ? main.root.position.y + baseY : 0,
      tz: 0,
      sx,
      sy,
    };
  }
  /** Height added to the main model by the plinth of the exhibition room. */
  let baseY = 0;
  /** What the text of a phone leaves free, in shares of the view's height. Null: the whole view. */
  let room: { top: number; height: number } | null = null;
  let view: View = viewAt(0);
  let goal: View = view;

  /** A transform at a point of the story. A pose holds until a later step changes it. */
  function poseAt(id: string, base: Standing, p: number): Pose {
    const list = steps();
    if (!list.some((s) => s.poses?.length)) return flat(base);
    const upTo = (n: number): Pose => {
      const t = { ...base };
      for (const s of list.slice(0, n + 1)) {
        const pose = s.poses?.find((x) => x.objectId === id);
        if (pose?.position) t.position = pose.position;
        if (pose?.rotation) t.rotation = pose.rotation;
        if (pose?.scale) t.scale = pose.scale;
        if (pose?.open !== undefined) t.open = pose.open;
      }
      return flat(t);
    };
    const i = Math.max(0, Math.min(list.length - 1, Math.floor(p)));
    const t = ease(Math.max(0, Math.min(1, p - i)));
    const a = upTo(i);
    if (t === 0) return a;
    const b = upTo(Math.min(list.length - 1, i + 1));
    return a.map((v, k) => mix(v, b[k]!, t)) as Pose;
  }

  const authored = (o: SceneObject): Standing => ({
    position: o.position,
    rotation: o.rotation,
    scale: o.scale,
    open: openingOf(o),
  });
  const mainBase = (): Standing => ({ ...REST, ...settings.scene.model?.transform });

  /** Moves everything towards the current step. Returns whether something is still on its way. */
  function settle(k: number): boolean {
    let moving = false;
    const to = (node: Node, target: Pose) => {
      if (node.id === held) return;
      if (k >= 1) {
        node.apply(target);
        return;
      }
      let near = true;
      const next = node.pose.map((v, i) => {
        const d = target[i]! - v;
        if (Math.abs(d) > 0.0005) near = false;
        return v + d * k;
      }) as Pose;
      node.apply(near ? target : next);
      if (!near) moving = true;
    };
    to(main, poseAt(settings.scene.id, mainBase(), position));
    for (const o of settings.scene.objects ?? []) {
      const node = objects.get(o.id);
      if (node) to(node, poseAt(o.id, authored(o), position));
    }
    return moving;
  }

  /* ---- loop ---- */

  let visible = true;
  let raf = 0;
  /** Set while the page has its turn between two frames, see rest(). */
  let resting: ReturnType<typeof setTimeout> | null = null;
  let last = performance.now();
  let clock = 0;
  let dirty = true;
  let frames = 0;
  /** Share of the full resolution in use, and the one to use from the next frame on. */
  let resolution = 1;
  let nextResolution = 1;
  let slowFrames = 0;
  let idle: ReturnType<typeof setTimeout> | null = null;
  const watchers = new Set<() => void>();

  /** Changing the size empties the canvas. Call this only right before draw(), or a blank frame shows. */
  function applyResolution() {
    resolution = nextResolution;
    const full = Math.min(window.devicePixelRatio || 1, PIXEL_RATIO[quality()]);
    const ratio = full * resolution;
    if (Math.abs(renderer.getPixelRatio() - ratio) > 0.001) renderer.setPixelRatio(ratio);
  }

  function animate(node: Node, motion: SceneObject['motion'], t: number) {
    const g = node.inner;
    if (!motion || !settings.motion) {
      if (g.position.y || g.rotation.x || g.rotation.y || g.rotation.z) {
        g.position.set(0, 0, 0);
        g.rotation.set(0, 0, 0);
      }
      return false;
    }
    const { kind, speed, amount } = motion;
    // Objects with different IDs start at different moments, so a group never bobs in unison
    const phase = [...node.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7) / 159;
    // They start from their places: the still picture shows them there
    const reach = amount * ease(Math.min(1, t / 1.6));
    switch (kind) {
      case 'float':
        g.position.y = Math.sin(t * speed * 1.1 + phase) * 0.055 * reach;
        g.rotation.z = Math.sin(t * speed * 0.7 + phase * 2) * 0.03 * reach;
        g.rotation.x = Math.cos(t * speed * 0.6 + phase) * 0.03 * reach;
        break;
      case 'spin':
        g.rotation.y = (t * speed * 0.6 * Math.max(0.05, amount)) % (Math.PI * 2);
        break;
      case 'sway':
        g.rotation.y = Math.sin(t * speed * 0.8 + phase) * 0.32 * reach;
        break;
      case 'follow':
        g.rotation.y = pointer.x * 0.42 * amount;
        g.rotation.x = -pointer.y * 0.28 * amount;
        return trailing();
    }
    return true;
  }

  const lookAt = new Vector3();
  function aim() {
    const az = (view.azimuth + user.yaw) * DEG;
    const el = Math.max(-80, Math.min(85, view.elevation + user.pitch)) * DEG;
    lookAt.set(view.tx, view.ty, view.tz);
    camera.position
      .set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az))
      .multiplyScalar(view.distance)
      .add(lookAt);
    camera.lookAt(lookAt);
    // A far near plane keeps labels from flickering against the surface they are printed on
    const near = Math.max(0.05, Math.min(0.6, view.distance * 0.05));
    if (Math.abs(camera.near - near) > near * 0.2) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    const [w, h] = [1000 * camera.aspect, 1000];
    if (Math.abs(view.sx) > 0.01 || Math.abs(view.sy) > 0.01)
      camera.setViewOffset(w, h, (-view.sx / 100) * w, (view.sy / 100) * h, w, h);
    else if (camera.view?.enabled) camera.clearViewOffset();
  }

  function render(frame?: Frame) {
    aim();
    let { aspect } = camera;
    if (frame) {
      const { x: w, y: h } = renderer.getSize(size);
      const { unit } = frame;
      camera.setViewOffset(unit, unit, (unit - w) / 2, unit / 2 - frame.rise * h, w, h);
      fov(1);
      aspect = frame.aspect;
    } else if (settings.narrow && settings.shifts && settings.scene.display.mobile === 'backdrop')
      aspect = PHONE_ASPECT;
    camera.updateMatrixWorld();
    scene3.updateMatrixWorld();
    stage.update(camera, Math.tan((settings.scene.camera.fov * DEG) / 2), aspect);
    renderer.render(scene3, camera);
  }

  function draw() {
    applyResolution();
    render();
    watchers.forEach((w) => w());
    emitHotspots();
    dirty = false;
  }

  function frame(now: number) {
    raf = 0;
    if (disposed) return;
    const elapsed = now - last;
    const dt = Math.min(slow ? 0.25 : 0.1, Math.max(0, elapsed) / 1000);
    last = now;
    clock += settings.motion ? dt : 0;
    const s = settings.scene;
    let moving = false;
    let turned = false;

    // Hands on the scene stop the turning; it picks up again after they let go
    const touched = now - user.at < 160 || Math.abs(user.vy) > 4;
    /** Somebody waits for this movement: it answers a hand or a step of the page. */
    let awaited = touched;
    const rpm = settings.motion && s.motion.autoRotate && !touched ? s.motion.rotateSpeed : 0;
    const circling = rpm > 0 && s.preset === 'spatial_exhibit';
    if (rpm > 0 && s.preset === 'product_turntable') {
      turntable.rotation.y = (turntable.rotation.y + rpm * 2 * Math.PI * (dt / 60)) % (2 * Math.PI);
      turned = true;
    } else if (circling) {
      const delta = rpm * 360 * (dt / 60);
      orbit += delta;
      goal = { ...goal, azimuth: goal.azimuth + delta };
      moving = true;
    }
    if (settings.motion && s.motion.autoRotate && s.motion.rotateSpeed > 0) moving = true;
    if (settings.still && turntable.rotation.y) {
      // The short way round
      const turn = Math.atan2(Math.sin(turntable.rotation.y), Math.cos(turntable.rotation.y));
      const left = halting ? turn * Math.pow(0.0004, dt) : 0;
      turntable.rotation.y = Math.abs(left) < 0.003 ? 0 : left;
      turned = true;
    }

    if (Math.abs(user.vy) > 0.5 || Math.abs(user.vp) > 0.5) {
      user.yaw += user.vy * dt;
      user.pitch = Math.max(-60, Math.min(60, user.pitch + user.vp * dt));
      const drag = Math.pow(0.04, dt);
      user.vy *= drag;
      user.vp *= drag;
      moving = awaited = true;
    }

    const k = settings.motion
      ? 1 - Math.pow(stepping ? 0.012 : 0.0008, dt)
      : halting
        ? 1 - Math.pow(0.0004, dt)
        : 1;
    let arrived = true;
    for (const key of VIEW_KEYS) {
      const d = goal[key] - view[key];
      if (Math.abs(d) > 0.0015) {
        view[key] += d * k;
        arrived = false;
      } else view[key] = goal[key];
    }
    if (!arrived) {
      moving = true;
      // The circling camera is always on its way
      awaited ||= stepping || !circling;
    }
    if (settle(k)) turned = awaited = true;
    else if (arrived) {
      stepping = false;
      if (!turntable.rotation.y) halting = false;
    }

    pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 6);
    pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 6);
    for (const o of s.objects ?? []) {
      const node = objects.get(o.id);
      if (node && animate(node, o.motion, clock)) turned = true;
    }
    const led = settings.motion && s.lighting.follow;
    const leant = lighting.lean(
      scene3,
      led ? pointer.x * LEAN.right : 0,
      led ? pointer.y * LEAN.up : 0,
    );
    // The first frame after a pointer event passes no time, so nothing has changed yet
    if (leant || (led && trailing())) moving = true;
    for (const node of [main, ...objects.values()])
      if (node.mixer && node.action) {
        node.mixer.update(dt);
        turned = true;
      }
    if (turned) {
      moving = true;
      // On phones the soft shadow follows every other frame
      if (quality() === 'high' || frames % 2 === 0) stage.invalidate();
    }
    frames++;

    if (moving || dirty) draw();
    if (visible && moving) {
      if (slow && !awaited) rest();
      else {
        raf = requestAnimationFrame(frame);
        pace(elapsed);
      }
      if (idle) clearTimeout(idle);
      idle = null;
    } else if (resolution < 1 && !idle) {
      // At rest there is time for every pixel
      idle = setTimeout(() => {
        idle = null;
        if (disposed || raf || resting) return;
        restore = resolution;
        nextResolution = 1;
        draw();
      }, 140);
    }
  }
  /** Resolution to return to when the picture starts moving again. */
  let restore = 1;

  /** Lowers the resolution while frames take too long. */
  function pace(ms: number) {
    if (ms > 26 && ms < 400) slowFrames++;
    else slowFrames = Math.max(0, slowFrames - 1);
    if (slowFrames <= 14 || resolution <= 0.6) return;
    slowFrames = 0;
    nextResolution = Math.max(0.6, resolution - 0.15);
  }

  /**
   * A processor that draws holds up everything else on the page. What only moves by itself therefore takes half of the
   * time at most: after a frame the page has as long as the frame took.
   */
  function rest() {
    const began = performance.now();
    // This runs once the frame has been painted, which is where the time goes
    resting = setTimeout(() => {
      const took = performance.now() - began;
      pace(took);
      resting = setTimeout(() => {
        resting = null;
        if (visible && !disposed) raf = requestAnimationFrame(frame);
      }, took);
    });
  }

  function kick() {
    // Until everything is there the page keeps its picture, and nothing is drawn
    if (raf || !ready || !visible || disposed) return;
    if (resting) {
      // The movement goes on in a moment. Only a new picture does not wait for that
      if (!dirty) return;
      clearTimeout(resting);
      resting = null;
    } else {
      if (restore < 1) {
        nextResolution = restore;
        restore = 1;
        dirty = true;
      }
      last = performance.now();
    }
    raf = requestAnimationFrame(frame);
  }

  /* ---- content ---- */

  let pending = 0;
  let ready = false;
  /** The browser has taken the graphics context away. */
  let lost = false;
  function begin() {
    pending++;
  }
  function done() {
    pending--;
    if (disposed) return;
    refit();
    emitInfo();
    kick();
    if (pending === 0 && !ready && !lost) void prepare();
  }

  let preparing = false;
  /** Shows the canvas, once a finished frame exists. */
  async function prepare() {
    if (preparing) return;
    preparing = true;
    await compile();
    preparing = false;
    // What has been added meanwhile brings us back here
    if (disposed || pending > 0) return;
    requestAnimationFrame(() => {
      if (disposed || ready || lost) return;
      ready = true;
      goal = viewAt(position);
      view = { ...goal };
      settle(1);
      draw();
      callbacks.onReady?.();
      dirty = true;
      kick();
    });
  }

  /** Has the browser compile the shaders on the side. A first draw would hold up the page for them. */
  async function compile() {
    const materials = new Set<Material>();
    scene3.traverse((o) => {
      if (o instanceof Mesh) [o.material].flat().forEach((m: Material) => materials.add(m));
    });
    const glass = [...materials].some((m) => m instanceof MeshPhysicalMaterial && m.transmission);
    // What stands behind glass is drawn into a texture first, by shaders of its own
    const behind = glass ? new WebGLRenderTarget(1, 1) : null;
    for (const target of behind ? [behind, null] : [null]) {
      renderer.setRenderTarget(target);
      const compiled = renderer.compileAsync(scene3, camera);
      renderer.setRenderTarget(null);
      await compiled;
      if (disposed || lost) break;
    }
    behind?.dispose();
  }

  function dress(node: Node, spec: SceneMaterial, key: string) {
    const q = quality();
    const next = JSON.stringify([spec, q, key]);
    if (!node.content || node.look === next) return;
    node.look = next;
    const kept = node.own;
    const body = createMaterial(spec, q);
    const accent = createMaterial(accentOf(spec), q);
    node.own = [body, accent];
    node.content.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const role = o.userData.role as SurfaceRole | undefined;
      if (role === 'body') o.material = body;
      else if (role === 'accent') o.material = accent;
    });
    kept.forEach((m) => m.dispose());
  }

  /** Replaces or restores the materials inside an uploaded model. */
  function dressModel(node: Node, spec: SceneMaterial | undefined) {
    const next = JSON.stringify([spec ?? null, quality(), node.source]);
    if (!node.content || node.look === next) return;
    node.look = next;
    const kept = node.own;
    node.own = [];
    node.content.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      if (!node.original.has(o)) node.original.set(o, o.material);
      if (!spec) {
        o.material = node.original.get(o)!;
        return;
      }
      const m = createMaterial(spec, quality());
      const first = node.original.get(o)!;
      const source = (Array.isArray(first) ? first[0] : first) as { normalMap?: Texture | null };
      if (source?.normalMap && !m.normalMap) m.normalMap = source.normalMap;
      node.own.push(m);
      o.material = m;
    });
    kept.forEach((m) => m.dispose());
  }

  function hang(node: Node, texture: Texture | null) {
    node.content?.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const role = o.userData.role as SurfaceRole | undefined;
      if (role !== 'picture' && role !== 'screen') return;
      o.visible = !!texture;
      if (!texture) return;
      const map = texture.clone();
      const image = texture.image as { width: number; height: number };
      const [a, b] = [image.width / image.height, node.built?.pictureAspect ?? 1];
      // Fill the area and crop the rest, like object-fit: cover
      if (a > b) {
        map.repeat.set(b / a, 1);
        map.offset.set((1 - b / a) / 2, 0);
      } else {
        map.repeat.set(1, a / b);
        map.offset.set(0, (1 - a / b) / 2);
      }
      const m =
        role === 'screen'
          ? new MeshPhysicalMaterial({
              color: 0x000000,
              emissive: 0xffffff,
              emissiveMap: map,
              roughness: 0.22,
              clearcoat: 0.6,
              clearcoatRoughness: 0.08,
            })
          : new MeshPhysicalMaterial({ map, roughness: 0.5 });
      const old = o.material as MeshPhysicalMaterial;
      (old.map ?? old.emissiveMap)?.dispose();
      old.dispose();
      o.material = m;
    });
  }

  async function syncPicture(node: Node, o: SceneObject) {
    if (o.source.kind !== 'catalog') return;
    const catalogKey = o.source.key;
    const url = o.image ? (settings.assets?.[assetKey(o.image)] ?? null) : null;
    const { primary, surface, text } = settings.colors;
    const key = `${node.source}|${url ?? [primary, surface, text].join()}`;
    if (node.picture === key) return;
    node.picture = key;
    const still = async () => {
      try {
        const { defaultPicture } = await import('./catalog/pictures');
        return defaultPicture(catalogKey, settings.colors);
      } catch {
        callbacks.onMissing?.();
        return null;
      }
    };
    const texture = url
      ? await loader.picture(url).catch(() => {
          callbacks.onMissing?.();
          return still();
        })
      : await still();
    if (!disposed && node.picture === key) hang(node, texture);
  }

  function play(node: Node, wanted: { clip?: string; autoplay: boolean } | undefined) {
    node.action?.stop();
    node.action = null;
    if (!node.clips.length || !node.content || !wanted?.autoplay || !settings.motion) return;
    node.mixer ??= new AnimationMixer(node.content);
    const clip = node.clips.find((c) => c.name === wanted.clip) ?? node.clips[0]!;
    node.action = node.mixer.clipAction(clip);
    node.action.play();
  }

  function shadowFlags() {
    const on = stage.casts;
    turntable.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const see = (o.material as MeshPhysicalMaterial).transmission > 0;
      o.castShadow = on && !see;
      o.receiveShadow = on;
    });
  }

  async function syncMain() {
    const s = settings.scene;
    const url = settings.modelUrl;
    const shown = (s.objects ?? []).some((o) => !o.hidden);
    // Without a model the scene shows its objects; without those, a neutral still life
    const source = url
      ? `model:${url}`
      : shown
        ? 'none'
        : `still:${s.preset}:${settings.colors.primary}:${quality()}`;
    if (main.source === source) {
      if (usingModel) dressModel(main, s.model?.material);
      play(main, s.model?.animation);
      return;
    }
    const token = ++main.token;
    const current = () => !disposed && token === main.token;
    begin();
    try {
      if (url) {
        const model = await loader.model(url);
        if (!current()) return;
        const clips = model.clips;
        main.show(normalize(model.root), source, null, true);
        main.clips = clips;
        usingModel = true;
        dressModel(main, settings.scene.model?.material);
        play(main, settings.scene.model?.animation);
      } else if (shown) {
        main.show(null, source, null, false);
        usingModel = false;
      } else {
        const { placeholder } = await import('./placeholder');
        if (!current()) return;
        main.show(
          normalize(placeholder(settings.scene.preset, settings.colors.primary, quality())),
          source,
          null,
          false,
        );
        usingModel = false;
      }
    } catch (err) {
      if (!current()) return;
      usingModel = false;
      // That may be the very file that did not arrive
      const shapes = await import('./placeholder').catch(() => null);
      if (!current()) return;
      const { preset } = settings.scene;
      const shape = shapes?.placeholder(preset, settings.colors.primary, quality());
      main.show(shape ? normalize(shape) : null, source, null, false);
      callbacks.onModelError?.(err);
      callbacks.onMissing?.();
    } finally {
      done();
    }
  }

  async function syncObject(o: SceneObject) {
    begin();
    try {
      if (ready) await placeObject(o);
      else {
        await breath();
        const latest = settings.scene.objects?.find((x) => x.id === o.id);
        if (latest && !disposed) await placeObject(latest);
      }
    } finally {
      done();
    }
  }

  async function placeObject(o: SceneObject) {
    let node = objects.get(o.id);
    if (!node) {
      node = new Node(o.id);
      objects.set(o.id, node);
      turntable.add(node.root);
      node.apply(poseAt(o.id, authored(o), position));
    }
    node.root.visible = !o.hidden;
    const url = o.source.kind === 'model' ? settings.assets?.[assetKey(o.source.asset)] : null;
    const source = o.source.kind === 'catalog' ? `catalog:${o.source.key}` : `model:${url ?? ''}`;
    if (node.source !== source) {
      const token = ++node.token;
      const current = () => !disposed && token === node.token && objects.get(o.id) === node;
      try {
        if (o.source.kind === 'catalog') {
          const { buildObject } = await import('./catalog');
          if (!current()) return;
          const built = buildObject(o.source.key);
          node.show(built.root, source, built, false);
        } else if (url) {
          const model = await loader.model(url);
          if (!current()) return;
          node.show(normalize(model.root), source, null, true);
          node.clips = model.clips;
        } else node.show(null, source, null, false);
      } catch {
        // One missing object must not take the scene down
        if (current()) node.show(null, source, null, false);
        callbacks.onMissing?.();
      }
      // Settings may have moved on while this was loading
      const latest = settings.scene.objects?.find((x) => x.id === o.id);
      if (!latest || !current()) return;
      o = latest;
    }
    if (o.source.kind === 'catalog') dress(node, catalogMaterial(o.source.key, o.material), source);
    else {
      dressModel(node, o.material);
      play(node, o.source.animation);
    }
    if (o.source.kind === 'catalog' && OBJECT_CATALOG[o.source.key].imageAspect)
      await syncPicture(node, o);
    if (disposed) return;
    shadowFlags();
    stage.invalidate();
    dirty = true;
    kick();
  }

  async function syncPlinth(on: boolean) {
    if (!on) {
      if (plinth) {
        scene3.remove(plinth.root);
        plinth.clear();
        plinth = null;
      }
      return;
    }
    if (plinth) return;
    const node = new Node('plinth');
    plinth = node;
    begin();
    try {
      const { buildObject } = await import('./catalog');
      if (disposed || plinth !== node) return;
      const built = buildObject('plinth_box');
      node.show(built.root, 'plinth', built, false);
      dress(node, { kind: 'matte', color: '#f3f2ef' }, 'plinth');
      node.root.scale.set(0.74, 0.8 / 0.42, 0.74);
      node.root.position.y = -1;
      scene3.add(node.root);
    } catch {
      callbacks.onMissing?.();
    } finally {
      done();
    }
  }

  const box = new Box3();
  const part = new Box3();
  /** Puts the floor under whatever stands lowest and fits shadows to the content. */
  function refit() {
    const s = settings.scene;
    const room = s.preset === 'spatial_exhibit';
    const turn = turntable.rotation.y;
    turntable.rotation.y = 0;
    turntable.position.y = 0;
    turntable.updateMatrixWorld(true);
    box.makeEmpty();
    if (main.content) box.union(part.setFromObject(main.root));
    const onPlinth = room && !!main.content;
    if (!held) baseY = onPlinth && !box.isEmpty() ? PLINTH_TOP - box.min.y : 0;
    for (const node of objects.values())
      if (node.content && node.root.visible) box.union(part.setFromObject(node.root));
    if (box.isEmpty()) box.set(new Vector3(-0.6, -1, -0.6), new Vector3(0.6, 0, 0.6));
    turntable.position.y = baseY;
    turntable.rotation.y = turn;
    void syncPlinth(onPlinth);
    const level = held ? stage.level : (s.stage?.level ?? (room ? -1 : box.min.y));
    if (onPlinth) box.union(part.set(new Vector3(-0.7, -1, -0.7), new Vector3(0.7, -0.2, 0.7)));
    stage.fit(box, level);
    shadowFlags();
    goal = viewAt(position);
    if (!ready) view = { ...goal };
    dirty = true;
  }

  /** How much more than the camera's angle the view shows. Also in site.css (--unit), for the still picture. */
  function widening(): number {
    const { aspect } = camera;
    const { narrow, shifts } = settings;
    // Above or below the text the subject fits the room, but on a phone it never gets tiny
    if (room) {
      const fitted = Math.max((narrow ? 0.82 : 1.25) / aspect, 1 / (1.4 * room.height));
      return narrow ? Math.min(fitted, 1 / (0.74 * aspect)) : fitted;
    }
    // Tall, narrow views keep the width of the composition instead of cutting it off
    const across = acrossOf(shifts, narrow) / aspect;
    // The same as in site.css, where a still is never smaller than the screen
    if (narrow)
      return Math.max(1, across, Math.min(1 / shareOf(shifts, narrow), PHONE_WIDTH / aspect));
    return Math.max(1, shifts ? Math.min(across, TALLEST) : across);
  }

  function fov(widen = widening()) {
    const base = settings.scene.camera.fov;
    camera.fov = (2 * Math.atan(Math.tan((base * DEG) / 2) * widen)) / DEG;
    camera.updateProjectionMatrix();
  }

  function applySettings() {
    const s = settings.scene;
    const next = JSON.stringify([s.lighting, s.stage, s.background, s.preset, quality()]);
    if (next !== look) {
      look = next;
      lighting.apply(scene3, s.lighting.preset, s.lighting.intensity, s.lighting.angle, quality());
      stage.configure({
        stage: s.stage,
        background: s.background,
        room: s.preset === 'spatial_exhibit',
        text: settings.colors.text,
        quality: quality(),
      });
      renderer.transmissionResolutionScale = quality() === 'high' ? 1 : 0.6;
    }
    fov();
    if (s.preset !== 'spatial_exhibit' || settings.still) orbit = 0;
    if (s.preset !== 'product_turntable') turntable.rotation.y = 0;

    const wanted = new Set((s.objects ?? []).map((o) => o.id));
    for (const [id, node] of objects)
      if (!wanted.has(id)) {
        turntable.remove(node.root);
        node.clear();
        node.token++;
        objects.delete(id);
      }
    begin();
    void syncMain();
    for (const o of s.objects ?? []) void syncObject(o);
    settle(1);
    done();
    goal = viewAt(position);
    if (!settings.motion && !halting) view = { ...goal };
  }

  function info(): EngineInfo {
    const s = settings.scene;
    const rotating = settings.motion && s.motion.autoRotate && s.preset !== 'scroll_explainer';
    const playing = [main, ...objects.values()].find((n) => n.action?.isRunning());
    return {
      rpm: rotating ? s.motion.rotateSpeed : 0,
      animation: playing?.action?.getClip().name ?? null,
      triangles: [main, ...objects.values()].reduce(
        (n, o) => n + (o.root.visible ? o.triangles : 0),
        0,
      ),
      usingModel,
    };
  }
  let told = '';
  function emitInfo() {
    const next = info();
    const key = JSON.stringify(next);
    if (key === told) return;
    told = key;
    callbacks.onInfo?.(next);
  }

  const projected = new Vector3();
  function emitHotspots() {
    const s = settings.scene;
    if (!callbacks.onHotspots || s.preset !== 'spatial_exhibit' || !s.hotspots?.length) return;
    const [w, h] = [host.clientWidth, host.clientHeight];
    callbacks.onHotspots(
      s.hotspots.map((spot) => {
        projected.set(...spot.position);
        turntable.localToWorld(projected);
        projected.project(camera);
        return {
          id: spot.id,
          x: ((projected.x + 1) / 2) * w,
          y: ((1 - projected.y) / 2) * h,
          visible: projected.z < 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1,
        };
      }),
    );
  }

  const size = new Vector2();
  /** Returns whether the view changed. The canvas may be empty afterwards. */
  function resize(): boolean {
    const [w, h] = [host.clientWidth || 1, host.clientHeight || 1];
    const el = host.querySelector<HTMLElement>('.site-scene__room');
    const left = el?.offsetHeight ? { top: el.offsetTop / h, height: el.offsetHeight / h } : null;
    renderer.getSize(size);
    const same = size.x === w && size.y === h;
    if (same && left?.top === room?.top && left?.height === room?.height) return false;
    room = left;
    if (!same) renderer.setSize(w, h, false);
    camera.aspect = w / h;
    fov();
    goal = viewAt(position);
    [view.sx, view.sy] = [goal.sx, goal.sy];
    dirty = true;
    return true;
  }

  let lostTimer: ReturnType<typeof setTimeout> | null = null;
  function halt() {
    if (raf) cancelAnimationFrame(raf);
    if (resting) clearTimeout(resting);
    if (idle) clearTimeout(idle);
    if (lostTimer) clearTimeout(lostTimer);
    raf = 0;
    resting = idle = lostTimer = null;
  }
  const onContextLost = (e: Event) => {
    e.preventDefault();
    halt();
    lost = true;
    ready = false;
    lostTimer = setTimeout(() => callbacks.onLost?.(), 3000);
  };
  const onContextRestored = () => {
    halt();
    lost = preparing = false;
    lighting.reset();
    look = '';
    // Like the first time: the shaders are compiled on the side, and then onReady tells of the picture
    applySettings();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  resize();
  // A new context and the light of the studio are enough work for a task each
  begin();
  void breath().then(() => {
    if (!disposed) applySettings();
    done();
  });

  const ray = new Raycaster();
  return {
    update(next) {
      if (next.still && !settings.still) {
        halting = settings.motion;
        user.yaw = user.pitch = user.vy = user.vp = 0;
        // The circling camera may have gone round several times
        view.azimuth = goal.azimuth - orbit + (((orbit + 180) % 360) - 180);
      } else if (!next.still) halting = false;
      settings = next;
      applySettings();
      emitInfo();
      dirty = true;
      kick();
    },
    setStep(p) {
      const jump = Math.abs(p - position) >= 0.999;
      position = p;
      goal = viewAt(p);
      if (jump) {
        stepping = true;
        user.yaw = user.pitch = user.vy = user.vp = 0;
      }
      if (!settings.motion) {
        view = { ...goal };
        settle(1);
        stage.invalidate();
      }
      dirty = true;
      kick();
    },
    nudge(yaw, pitch) {
      user.yaw += yaw;
      user.pitch = Math.max(-60, Math.min(60, user.pitch + pitch));
      user.vy = user.vp = 0;
      user.at = performance.now();
      dirty = true;
      kick();
    },
    release(yawSpeed, pitchSpeed) {
      if (!settings.motion) return;
      user.vy = Math.max(-540, Math.min(540, yawSpeed));
      user.vp = Math.max(-180, Math.min(180, pitchSpeed));
      kick();
    },
    point(x, y) {
      pointer.tx = x;
      pointer.ty = y;
      const { lighting: light, objects: all } = settings.scene;
      if (light.follow || all?.some((o) => o.motion?.kind === 'follow')) kick();
    },
    resize() {
      if (!resize()) return;
      // Size observers run after the frame callbacks and before painting: waiting would show a gap
      if (ready && visible) draw();
      else kick();
    },
    setVisible(v) {
      visible = v;
      if (v) {
        dirty = true;
        kick();
      }
    },
    info,
    view: () => ({
      azimuth: view.azimuth + user.yaw,
      elevation: Math.max(-80, Math.min(85, view.elevation + user.pitch)),
      distance: view.distance,
      shift: [view.sx, view.sy],
      rise: room?.height ?? 1,
    }),
    resetView() {
      user.yaw = user.pitch = user.vy = user.vp = 0;
      dirty = true;
      kick();
    },
    pick(x, y) {
      ray.setFromCamera(new Vector2(x, y), camera);
      const hit = ray
        .intersectObject(turntable, true)
        .find((h) => h.object.visible && h.object instanceof Mesh);
      for (let o: Object3D | null = hit?.object ?? null; o; o = o.parent)
        if (o.userData.voxigonId) return o.userData.voxigonId as string;
      return null;
    },
    capture(width, height, frame, over) {
      room = null;
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      fov();
      stage.invalidate();
      render(frame);
      over?.();
      // At full quality browsers write WebP without loss, so gradients keep their dithering
      const blob = new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/webp', 1));
      resize();
      draw();
      return blob;
    },
    internals: () => ({
      scene: scene3,
      camera,
      renderer,
      stage,
      node: (id) => (id === settings.scene.id ? main.root : (objects.get(id)?.root ?? null)),
      hold(id) {
        held = id;
      },
      paint() {
        dirty = true;
        kick();
      },
      redraw() {
        stage.invalidate();
        dirty = true;
        kick();
      },
      onFrame(cb) {
        watchers.add(cb);
        return () => watchers.delete(cb);
      },
    }),
    dispose() {
      disposed = true;
      halt();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      main.clear();
      objects.forEach((n) => n.clear());
      plinth?.clear();
      stage.dispose();
      lighting.dispose();
      loader.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
