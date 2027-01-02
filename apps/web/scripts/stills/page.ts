/**
 * Runs in the browser that `scripts/build-stills.ts` opens. Draws the pictures the studio shows for
 * objects, materials, light and finished sets, with the materials, light and engine of the sites.
 */
import {
  createScene,
  MATERIAL_KEYS,
  OBJECT_CATALOG,
  OBJECT_KEYS,
  type MaterialKey,
  type ObjectKey,
  type Scene,
} from '@mirai/site-schema';
import * as THREE from 'three';
import { closingDocument } from '@/marketing/closing-document';
import { HOME_OBJECT, homeDocument } from '@/marketing/home-document';
import { PICTURE } from '@/marketing/picture';
import { picturesDocument } from '@/marketing/pictures-document';
import { turnMarks } from '@/marketing/turn-marks';
import { buildObject } from '@/site-renderer/scene/catalog';
import { assetKey } from '@/site-renderer/scene/assets';
import { createEngine } from '@/site-renderer/scene/engine';
import { drawStill } from '@/site-renderer/scene/draw-still';
import { Lighting } from '@/site-renderer/scene/environment';
import { accentOf, catalogMaterial, createMaterial } from '@/site-renderer/scene/materials';
import { stillFrames, stillScene, stillSource, type StillKind } from '@/site-renderer/scene/stills';
import { buildTemplate, TEMPLATE_KEYS, type TemplateKey } from '@/templates';
import * as sets from '@/templates/scenes';
import { SAMPLE } from './sample';

export type PictureKind = 'objects' | 'materials' | 'lights' | 'sets';

const LIGHTS = ['studio', 'daylight', 'warm', 'cool', 'dramatic', 'noir'] as const;
const say = sets.sayIn('en');
const SETS = {
  speaker: () => sets.speaker(say),
  app: () => sets.app(say),
  shop: () => sets.shop(say),
  exploded: () => sets.exploded(say, [], ['', '', '', '']),
  room: () => sets.room(say, []),
  architecture: () => sets.architecture(say),
  sculpture: () => sets.sculpture(say),
  festival: () => sets.festival(),
};
/** One step lighter than the panels of the studio, so that dark objects keep their outline. */
const GROUND = '#242424';

/** Stands in for the customer's picture: a page made of plain blocks. */
function sample(aspect: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = Math.round(512 / aspect);
  const g = c.getContext('2d')!;
  const u = Math.min(c.width, c.height) / 12;
  const block = (x: number, y: number, w: number, h: number, fill: string) => {
    g.fillStyle = fill;
    g.fillRect(x, y, w, h);
  };
  block(0, 0, c.width, c.height, '#f3f3f1');
  block(u, u, c.width - 2 * u, c.height * 0.46, '#c9ccd1');
  block(u, c.height * 0.46 + 2 * u, c.width * 0.62, u, '#1d1d1f');
  block(u, c.height * 0.46 + 3.6 * u, c.width * 0.44, u * 0.5, '#8d8d92');
  block(u, c.height * 0.46 + 4.7 * u, c.width * 0.5, u * 0.5, '#8d8d92');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

let shared: { renderer: THREE.WebGLRenderer; lighting: Lighting } | null = null;
function studio(size: number) {
  if (!shared) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.toneMapping = THREE.NeutralToneMapping;
    shared = { renderer, lighting: new Lighting(renderer) };
  }
  shared.renderer.setSize(size, size);
  return shared;
}

interface Shot {
  key: ObjectKey;
  material?: { kind: MaterialKey; color?: string };
  light?: (typeof LIGHTS)[number];
  /** Degrees around and above the object. */
  from: [number, number];
  room: number;
  size: number;
}

function draw({ key, material, light = 'studio', from, room, size }: Shot): string {
  const { renderer, lighting } = studio(size);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(GROUND);
  lighting.apply(scene, light, 1.1, 0);
  scene.add(lighting.key);
  const built = buildObject(key);
  const spec = material ?? catalogMaterial(key);
  const body = createMaterial(spec, 'high');
  const accent = createMaterial(accentOf(spec), 'high');
  const picture = sample(built.pictureAspect ?? 1);
  const print = new THREE.MeshStandardMaterial({ map: picture, roughness: 0.5 });
  const lit = new THREE.MeshBasicMaterial({ map: picture, toneMapped: false });
  built.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const { role } = mesh.userData;
    if (role === 'body') mesh.material = body;
    else if (role === 'accent') mesh.material = accent;
    else if (role === 'picture') [mesh.material, mesh.visible] = [print, true];
    else if (role === 'screen') [mesh.material, mesh.visible] = [lit, true];
  });
  scene.add(built.root);
  const ball = new THREE.Box3().setFromObject(built.root).getBoundingSphere(new THREE.Sphere());
  const [az, el] = from.map((d) => (d * Math.PI) / 180) as [number, number];
  const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 80);
  const away = (ball.radius * room) / Math.sin((12 * Math.PI) / 180);
  camera.position
    .set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el))
    .multiplyScalar(away)
    .add(ball.center);
  camera.lookAt(ball.center);
  if (material && ['glass', 'frosted'].includes(material.kind)) {
    // Something to see through it
    for (const [i, x] of [-1.1, -0.35, 0.4, 1.15].entries()) {
      const bar = new THREE.Mesh(
        new THREE.PlaneGeometry(0.34, 5),
        new THREE.MeshBasicMaterial({ color: i % 2 ? '#e9e9e9' : '#7d7d7d' }),
      );
      bar.position.set(x, 0, -2.2);
      bar.quaternion.copy(camera.quaternion);
      scene.add(bar);
    }
  }
  renderer.render(scene, camera);
  scene.remove(lighting.key);
  return renderer.domElement.toDataURL('image/png');
}

/** Where an object is seen from its best side. Everything else is seen a little from the left. */
const SIDE: Partial<Record<ObjectKey, [number, number]>> = {
  arch: [-32, 12],
  stairs: [-38, 22],
  wave: [-24, 26],
  ring: [-34, 14],
  torus: [-24, 28],
  disc: [-42, 10],
  laptop: [-24, 16],
  curtain: [-12, 6],
  plinth: [-24, 18],
  plinth_box: [-34, 20],
  steps_round: [-24, 24],
  panel: [-32, 10],
  card: [-26, 14],
};
/** Wide and flat objects reach the edge of the ball they are measured by. */
const WIDE: readonly ObjectKey[] = ['plinth_box', 'wave', 'stairs', 'laptop', 'curtain'];

async function drawSet(key: keyof typeof SETS): Promise<string> {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;width:640px;height:400px';
  document.body.append(host);
  const draft = SETS[key]();
  const base = createScene(draft.preset, 'x', 'en');
  // The page puts the subject beside its text. A picture of the set alone wants it in the middle
  const scene: Scene = {
    ...draft,
    id: base.id,
    alt: 'x',
    camera: { ...draft.camera, shift: [0, 0] },
    ...(draft.steps ? { steps: draft.steps.map(({ sectionId: _, ...s }) => s) } : {}),
    ...(draft.hotspots ? { hotspots: [] } : {}),
  };
  const engine = await new Promise<ReturnType<typeof createEngine>>((ok, fail) => {
    const it = createEngine(
      host,
      {
        scene,
        narrow: false,
        motion: false,
        still: true,
        colors: { primary: '#1d1d1f', surface: '#f3f3f1', text: '#1d1d1f' },
        modelUrl: null,
      },
      { onReady: () => ok(it), onLost: () => fail(new Error('context lost')) },
    );
  });
  // A story opens its object only in the second step, which shows best what the set is about
  if (key === 'exploded') engine.setStep(1);
  await new Promise((r) => setTimeout(r, 300));
  const blob = await engine.capture(640, 400);
  engine.dispose();
  host.remove();
  return dataUrl(blob!);
}

const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((ok) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.readAsDataURL(blob);
  });

/** The first view of a template, as its pages show it before the 3D runs. */
async function template(key: TemplateKey, kind: StillKind) {
  const doc = buildTemplate(key, { name: 'voxigon' });
  const { scene, sections } = doc.pages[0]!;
  if (!scene) throw new Error(`${key} opens without 3D`);
  const { colors } = doc.theme;
  const frame = stillFrames({ scene, sections })[kind];
  const blob = await drawStill({ scene, kind, frame, colors, modelUrl: null });
  if (!blob) throw new Error(`${key} could not be drawn`);
  return {
    source: stillSource({ scene, sections }, colors, {}, kind),
    size: [frame.width, frame.height],
    url: await dataUrl(blob),
  };
}

/**
 * The first view of voxigon's own front page: the solid with the marks of the studio around it, as it is
 * found when the editor on that page takes over.
 */
async function home(kind: StillKind) {
  const doc = homeDocument('en');
  const { sections, scene } = doc.pages[0]!;
  const { colors } = doc.theme;
  const frame = stillFrames({ scene: scene!, sections })[kind];
  const host = document.createElement('div');
  // As large as the picture: the marks keep their width in pixels
  host.style.cssText = `position:absolute;top:0;left:0;width:${frame.width}px;height:${frame.height}px`;
  document.body.append(host);
  const engine = await new Promise<ReturnType<typeof createEngine>>((ok, fail) => {
    const it = createEngine(
      host,
      {
        scene: stillScene(scene!),
        narrow: kind === 'phone',
        motion: false,
        still: true,
        colors,
        modelUrl: null,
      },
      { onReady: () => ok(it), onLost: () => fail(new Error('context lost')) },
    );
  });
  const at = engine.internals();
  const marks = turnMarks(at);
  const solid = at.node(HOME_OBJECT)!;
  const blob = await engine.capture(frame.width, frame.height, frame, () => marks.draw(solid));
  marks.dispose();
  engine.dispose();
  host.remove();
  return {
    source: stillSource({ scene: scene!, sections }, colors, {}, kind),
    size: [frame.width, frame.height],
    url: await dataUrl(blob!),
  };
}

/** The picture that stands in for the visitor's on the front page. */
async function samplePicture(size: number) {
  const colors = { primary: '#1d1d1f', surface: '#ffffff', text: '#1d1d1f' };
  const frame = { width: size, height: size, unit: size, rise: 0.5, aspect: 1 };
  const blob = await drawStill({ scene: SAMPLE, kind: 'wide', frame, colors, modelUrl: null });
  if (!blob) throw new Error('the sample picture could not be drawn');
  return { source: JSON.stringify([SAMPLE, size]), size: [size, size], url: await dataUrl(blob) };
}

/**
 * The first of the objects that carry that picture, without the next one waiting below: it only comes up
 * when the 3D runs. `picture` is its address and what it was made from.
 */
async function pictures(kind: StillKind, picture: { url: string; source: string }) {
  const doc = picturesDocument('en');
  const { sections, scene: whole } = doc.pages[0]!;
  const first = whole!.steps![0]!;
  const scene = {
    ...whole!,
    objects: whole!.objects!.slice(0, 1),
    steps: [{ ...first, poses: first.poses!.slice(0, 1) }],
  };
  const { colors } = doc.theme;
  const key = assetKey(PICTURE);
  const frame = stillFrames({ scene, sections })[kind];
  const blob = await drawStill({
    scene,
    kind,
    frame,
    colors,
    modelUrl: null,
    assets: { [key]: picture.url },
  });
  if (!blob) throw new Error('the objects with pictures could not be drawn');
  return {
    source: stillSource({ scene, sections }, colors, { [key]: picture.source }, kind),
    size: [frame.width, frame.height],
    url: await dataUrl(blob),
  };
}

/** The solid at the end of the page, closed: without 3D this is all a visitor sees of it. */
async function closing(kind: StillKind) {
  const doc = closingDocument('en');
  const { sections, scene: whole } = doc.pages[0]!;
  const scene = { ...whole!, steps: whole!.steps!.slice(-1) };
  const page = { scene, sections, led: true };
  const { colors } = doc.theme;
  const frame = stillFrames(page)[kind];
  const blob = await drawStill({ scene, kind, frame, colors, modelUrl: null });
  if (!blob) throw new Error('the last view could not be drawn');
  return {
    source: stillSource(page, colors, {}, kind),
    size: [frame.width, frame.height],
    url: await dataUrl(blob),
  };
}

const NEUTRAL: Partial<Record<MaterialKey, string>> = {
  matte: '#cfcfcf',
  satin: '#cfcfcf',
  gloss: '#cfcfcf',
  ceramic: '#f2f2f0',
  fabric: '#b9b3a9',
  rubber: '#6d6d70',
  glow: '#ffffff',
};

const keys: Record<PictureKind, readonly string[]> = {
  objects: OBJECT_KEYS,
  materials: MATERIAL_KEYS,
  lights: LIGHTS,
  sets: Object.keys(SETS),
};
const render = async (kind: PictureKind, key: string): Promise<string> => {
  switch (kind) {
    case 'objects': {
      const k = key as ObjectKey;
      const flat = OBJECT_CATALOG[k].category === 'mockup';
      return draw({
        key: k,
        from: SIDE[k] ?? (flat ? [-24, 8] : [-28, 16]),
        room: WIDE.includes(k) ? 1.12 : 0.98,
        size: 480,
      });
    }
    case 'materials': {
      const k = key as MaterialKey;
      const material = { kind: k, ...(NEUTRAL[k] ? { color: NEUTRAL[k] } : {}) };
      return draw({ key: 'sphere', material, from: [-20, 14], room: 0.68, size: 384 });
    }
    case 'lights':
      return draw({
        key: 'voxigon',
        material: { kind: 'satin', color: '#cfcfcf' },
        light: key as (typeof LIGHTS)[number],
        from: [-26, 16],
        room: 0.68,
        size: 384,
      });
    case 'sets':
      return drawSet(key as keyof typeof SETS);
  }
};
document.documentElement.dataset.voxigonQuality = 'high';
Object.assign(window, {
  stills: {
    keys,
    render,
    templates: TEMPLATE_KEYS,
    template,
    home,
    sample: samplePicture,
    pictures,
    closing,
  },
});
