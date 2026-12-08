/**
 * 3D演出の描画エンジン（three.js）。SceneBlock から必要になった時点で読み込む。
 * 生成コードは実行せず、設計データ（Scene）のパラメーターだけで3系統の演出を組み立てる。
 *   product_turntable：商品を台座の上で回転（ドラッグ・キー操作で向きを変える）
 *   scroll_explainer ：段階ごとのカメラ位置へ移動（スクロール・ボタン・キー操作）
 *   spatial_exhibit  ：展示室の台座に置き、カメラがゆっくり周回。注目点を画面上に重ねる
 */
import type { Scene } from '@mirai/site-schema';
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export interface EngineSettings {
  scene: Scene;
  /** 幅640px以下（スマホの構図・画質を使う） */
  narrow: boolean;
  /** 動きを有効にするか（動きを減らす設定・スマホで停止・利用者の一時停止を反映済み） */
  motion: boolean;
  colors: { primary: string; surface: string; text: string };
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

export interface SceneEngine {
  update(settings: EngineSettings): void;
  setModel(url: string | null): Promise<void>;
  setStep(index: number): void;
  nudge(yawDeg: number, pitchDeg: number): void;
  resize(): void;
  setVisible(visible: boolean): void;
  info(): EngineInfo;
  dispose(): void;
}

export interface EngineCallbacks {
  onInfo?(info: EngineInfo): void;
  onHotspots?(positions: HotspotPosition[]): void;
  onModelError?(error: unknown): void;
}

const DEG = Math.PI / 180;
const QUALITY_PIXEL_RATIO = { low: 1, medium: 1.5, high: 2 } as const;

function lightingRig(preset: Scene['lighting']['preset'], intensity: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'lighting';
  const dir = (color: number, power: number, pos: [number, number, number]) => {
    const l = new THREE.DirectionalLight(color, power * intensity);
    l.position.set(...pos);
    g.add(l);
  };
  const hemi = (sky: number, ground: number, power: number) =>
    g.add(new THREE.HemisphereLight(sky, ground, power * intensity));
  switch (preset) {
    case 'studio':
      hemi(0xffffff, 0x8a8a8a, 0.7);
      dir(0xffffff, 1.8, [3, 4, 2]);
      dir(0xffffff, 0.6, [-3, 2, 1]);
      dir(0xffffff, 0.9, [0, 3, -4]);
      break;
    case 'warm':
      hemi(0xfff1e0, 0x5a4636, 0.6);
      dir(0xffd2a1, 2, [2.5, 4, 2]);
      dir(0xffe9d6, 0.5, [-3, 1.5, 1]);
      break;
    case 'cool':
      hemi(0xe6f0ff, 0x3a4660, 0.7);
      dir(0xdfe9ff, 1.6, [3, 4, 2]);
      dir(0x9fc3ff, 1.1, [-1, 2.5, -4]);
      break;
    case 'dramatic':
      hemi(0xffffff, 0x000000, 0.15);
      dir(0xffffff, 3, [4, 3, 0.5]);
      dir(0x88aaff, 1.2, [-2, 2, -4]);
      break;
    case 'daylight':
      hemi(0xbfdfff, 0x8d7b5a, 1);
      dir(0xfff6e5, 1.4, [-2, 6, 3]);
      break;
  }
  return g;
}

/** 素材がないときの仮の形（イメージ表示を付ける）。ブランドの主色を使う */
function placeholderModel(preset: Scene['preset'], color: string): THREE.Object3D {
  const g = new THREE.Group();
  const main = new THREE.MeshStandardMaterial({ color, metalness: 0.3, roughness: 0.35 });
  const neutral = new THREE.MeshStandardMaterial({
    color: 0xd4d4d8,
    metalness: 0.6,
    roughness: 0.3,
  });
  if (preset === 'spatial_exhibit') {
    g.add(new THREE.Mesh(new THREE.TorusKnotGeometry(0.45, 0.14, 160, 24), main));
  } else if (preset === 'scroll_explainer') {
    // 段階の説明（サービス・手順）：特定の製品の形にせず、上がっていく3つの段と到達点で示す
    for (let i = 0; i < 3; i++) {
      const h = 0.16 + i * 0.2;
      const step = new THREE.Mesh(new THREE.BoxGeometry(0.46, h, 0.46), i === 2 ? main : neutral);
      step.position.set(-0.52 + i * 0.52, -0.62 + h / 2, 0);
      g.add(step);
    }
    const goal = new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 16), main);
    goal.position.set(0.52, -0.62 + 0.56 + 0.22, 0);
    g.add(goal);
  } else {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.09, 32, 96), main);
    ring.position.y = 0.35;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.6, 16), neutral);
    stem.position.y = -0.3 + 0.0;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.08, 48), neutral);
    base.position.y = -0.62;
    g.add(ring, stem, base);
  }
  return g;
}

function contactShadow(): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx2d = c.getContext('2d');
  if (ctx2d) {
    const grad = ctx2d.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, 'rgba(0,0,0,0.35)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx2d.fillStyle = grad;
    ctx2d.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 2.6),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function exhibitRoom(wallColor: string, floorColor: string): THREE.Group {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 14),
    new THREE.MeshStandardMaterial({ color: floorColor, roughness: 0.9 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1;
  const wallMat = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 1 });
  const back = new THREE.Mesh(new THREE.BoxGeometry(14, 6, 0.1), wallMat);
  back.position.set(0, 2, -4);
  const side = new THREE.Mesh(new THREE.BoxGeometry(0.1, 6, 8), wallMat);
  side.position.set(-5, 2, 0);
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 0.8, 1.4),
    new THREE.MeshStandardMaterial({ color: 0xf5f5f4, roughness: 0.7 }),
  );
  plinth.position.y = -0.6;
  g.add(floor, back, side, plinth);
  return g;
}

function countTriangles(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry;
    n += Math.floor((geo.index ? geo.index.count : (geo.attributes.position?.count ?? 0)) / 3);
  });
  return n;
}

function disposeObject(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
      m.dispose();
    }
  });
}

/** モデルを原点中心・外接球の半径1に正規化する（素材ごとの大きさの違いを吸収し、カメラ値を共通化） */
function normalize(obj: THREE.Object3D): THREE.Object3D {
  const box = new THREE.Box3().setFromObject(obj);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const wrap = new THREE.Group();
  const scale = sphere.radius > 0 ? 1 / sphere.radius : 1;
  obj.position.sub(sphere.center);
  wrap.add(obj);
  wrap.scale.setScalar(scale);
  return wrap;
}

export function createEngine(
  host: HTMLElement,
  initial: EngineSettings,
  callbacks: EngineCallbacks = {},
): SceneEngine {
  let settings = initial;
  const quality = () => (settings.narrow ? (settings.scene.mobile?.quality ?? 'medium') : 'high');
  const renderer = new THREE.WebGLRenderer({
    antialias: quality() !== 'low',
    alpha: true,
    powerPreference: 'low-power',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY_PIXEL_RATIO[quality()]));
  const canvas = renderer.domElement;
  canvas.className = 'site-scene__canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.prepend(canvas);

  const scene3 = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(settings.scene.camera.fov, 1, 0.05, 100);
  const stage = new THREE.Group();
  scene3.add(stage);
  let lights = lightingRig(settings.scene.lighting.preset, settings.scene.lighting.intensity);
  scene3.add(lights);
  let room: THREE.Group | null = null;
  const shadow = contactShadow();
  const modelHolder = new THREE.Group();
  stage.add(modelHolder, shadow);

  // デコーダーの置き場所。公開版はページの <html data-mirai-vendor> で、その公開版に同梱した版を指す
  // （アプリを更新しても、公開済みのページは自分の版の three.js とデコーダーを使い続ける）
  const vendor = document.documentElement.dataset.miraiVendor ?? '/vendor/three/';
  const draco = new DRACOLoader().setDecoderPath(`${vendor}draco/`);
  const ktx2 = new KTX2Loader().setTranscoderPath(`${vendor}basis/`).detectSupport(renderer);
  const loader = new GLTFLoader()
    .setDRACOLoader(draco)
    .setKTX2Loader(ktx2)
    .setMeshoptDecoder(MeshoptDecoder);

  let current: THREE.Object3D | null = null;
  let usingModel = false;
  let mixer: THREE.AnimationMixer | null = null;
  let clips: THREE.AnimationClip[] = [];
  let action: THREE.AnimationAction | null = null;
  let triangles = 0;
  let modelToken = 0;
  /** 正規化後のモデル下端（台座・影の位置合わせに使う） */
  let modelBottom = -1;

  // カメラの球面座標（度）。演出の基準値＋利用者の操作分
  const view = { azimuth: 25, elevation: 10, distance: 3, userYaw: 0, userPitch: 0 };
  const target = { azimuth: 25, elevation: 10, distance: 3 };
  let stepIndex = 0;
  /** 空間展示の周回角（設定の変更や一時停止で元の向きへ戻さないため、基準の向きとは別に持つ） */
  let orbit = 0;
  let visible = true;
  let raf = 0;
  let last = performance.now();
  let dirty = true;

  const disposed = { value: false };

  function animationName(): string | null {
    return action && action.isRunning() ? action.getClip().name : null;
  }

  function info(): EngineInfo {
    const s = settings.scene;
    const rotating = settings.motion && s.motion.autoRotate && s.preset !== 'scroll_explainer';
    return {
      rpm: rotating ? s.motion.rotateSpeed : 0,
      animation: animationName(),
      triangles,
      usingModel,
    };
  }

  function emitInfo() {
    callbacks.onInfo?.(info());
  }

  function baseView() {
    const s = settings.scene;
    const distance = settings.narrow
      ? (s.mobile?.distance ?? s.camera.distance)
      : s.camera.distance;
    if (s.preset === 'scroll_explainer' && s.steps?.length) {
      const st = s.steps[Math.min(stepIndex, s.steps.length - 1)]!.camera;
      return { azimuth: st.azimuth, elevation: st.elevation, distance: st.distance };
    }
    const elevation = Math.atan2(s.camera.height, distance) / DEG;
    return { azimuth: 25, elevation, distance };
  }

  function applyAnimation() {
    const s = settings.scene;
    action?.stop();
    action = null;
    if (!mixer || clips.length === 0) return;
    const wanted = s.model?.animation;
    if (!wanted?.autoplay || !settings.motion) return;
    const clip = (wanted.clip && clips.find((c) => c.name === wanted.clip)) || clips[0]!;
    action = mixer.clipAction(clip);
    action.play();
  }

  function placeModel(obj: THREE.Object3D) {
    if (current) {
      modelHolder.remove(current);
      disposeObject(current);
    }
    current = normalize(obj);
    current.updateMatrixWorld(true);
    modelBottom = new THREE.Box3().setFromObject(current).min.y;
    modelHolder.add(current);
    shadow.position.y = modelBottom - 0.01;
    triangles = countTriangles(current);
  }

  function applySettings() {
    const s = settings.scene;
    camera.fov = s.camera.fov;
    camera.updateProjectionMatrix();
    scene3.remove(lights);
    lights = lightingRig(s.lighting.preset, s.lighting.intensity);
    scene3.add(lights);
    scene3.background = s.background.transparent ? null : new THREE.Color(s.background.color);

    const wantRoom = s.preset === 'spatial_exhibit';
    if (wantRoom && !room) {
      room = exhibitRoom(s.background.color, settings.colors.surface);
      stage.add(room);
    } else if (!wantRoom && room) {
      stage.remove(room);
      disposeObject(room);
      room = null;
    }
    if (!usingModel) placeModel(placeholderModel(s.preset, settings.colors.primary));
    // 展示では台座（上面 y=-0.2）の上、その他は原点に置く
    modelHolder.position.y = wantRoom ? -0.2 - modelBottom : 0;
    shadow.visible = !wantRoom;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY_PIXEL_RATIO[quality()]));
    Object.assign(target, baseView());
    if (s.preset === 'spatial_exhibit') target.azimuth += orbit;
    else orbit = 0;
    if (!settings.motion) Object.assign(view, target);
    applyAnimation();
    dirty = true;
    emitInfo();
  }

  function resize() {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  }

  const projected = new THREE.Vector3();
  function emitHotspots() {
    const s = settings.scene;
    if (!callbacks.onHotspots || s.preset !== 'spatial_exhibit' || !s.hotspots?.length) return;
    const w = host.clientWidth;
    const h = host.clientHeight;
    callbacks.onHotspots(
      s.hotspots.map((hs) => {
        projected.set(...hs.position);
        modelHolder.localToWorld(projected);
        projected.project(camera);
        return {
          id: hs.id,
          x: ((projected.x + 1) / 2) * w,
          y: ((1 - projected.y) / 2) * h,
          visible: projected.z < 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1,
        };
      }),
    );
  }

  function frame(now: number) {
    raf = 0;
    if (disposed.value) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const s = settings.scene;
    const rpm = settings.motion && s.motion.autoRotate ? s.motion.rotateSpeed : 0;
    let moving = false;
    if (rpm > 0 && s.preset === 'product_turntable') {
      modelHolder.rotation.y += rpm * 2 * Math.PI * (dt / 60);
      moving = true;
    } else if (rpm > 0 && s.preset === 'spatial_exhibit') {
      const delta = rpm * 360 * (dt / 60);
      orbit += delta;
      target.azimuth += delta;
      moving = true;
    }
    // カメラを目標へ（動きを減らす設定では即時）
    const k = settings.motion ? 1 - Math.pow(0.001, dt) : 1;
    for (const key of ['azimuth', 'elevation', 'distance'] as const) {
      const d = target[key] - view[key];
      if (Math.abs(d) > 0.001) {
        view[key] += d * k;
        moving = true;
      } else view[key] = target[key];
    }
    if (mixer && action) {
      mixer.update(dt);
      moving = true;
    }
    if (moving || dirty) {
      const az = (view.azimuth + view.userYaw) * DEG;
      const el = Math.max(-80, Math.min(80, view.elevation + view.userPitch)) * DEG;
      const r = view.distance;
      camera.position.set(
        r * Math.cos(el) * Math.sin(az),
        r * Math.sin(el),
        r * Math.cos(el) * Math.cos(az),
      );
      camera.position.y += modelHolder.position.y;
      camera.lookAt(0, modelHolder.position.y, 0);
      renderer.render(scene3, camera);
      emitHotspots();
      dirty = false;
    }
    if (visible && (moving || dirty)) raf = requestAnimationFrame(frame);
  }

  function kick() {
    if (!raf && visible && !disposed.value) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }

  resize();
  applySettings();
  Object.assign(view, target);
  kick();

  return {
    update(next) {
      settings = next;
      applySettings();
      kick();
    },
    async setModel(url) {
      const token = ++modelToken;
      if (!url) {
        usingModel = false;
        mixer = null;
        clips = [];
        applySettings();
        kick();
        return;
      }
      try {
        const gltf = await loader.loadAsync(url);
        if (disposed.value || token !== modelToken) {
          disposeObject(gltf.scene);
          return;
        }
        usingModel = true;
        placeModel(gltf.scene);
        clips = gltf.animations;
        mixer = clips.length ? new THREE.AnimationMixer(gltf.scene) : null;
        applySettings();
        kick();
      } catch (err) {
        if (token !== modelToken) return;
        usingModel = false;
        mixer = null;
        clips = [];
        applySettings();
        kick();
        callbacks.onModelError?.(err);
      }
    },
    setStep(index) {
      stepIndex = index;
      Object.assign(target, baseView());
      view.userYaw = 0;
      view.userPitch = 0;
      if (!settings.motion) Object.assign(view, target);
      dirty = true;
      kick();
    },
    nudge(yaw, pitch) {
      view.userYaw += yaw;
      view.userPitch = Math.max(-60, Math.min(60, view.userPitch + pitch));
      dirty = true;
      kick();
    },
    resize() {
      resize();
      kick();
    },
    setVisible(v) {
      visible = v;
      if (v) {
        dirty = true;
        kick();
      }
    },
    info,
    dispose() {
      disposed.value = true;
      if (raf) cancelAnimationFrame(raf);
      disposeObject(stage);
      draco.dispose();
      ktx2.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
