import {
  createScene,
  defaultLang,
  oneLine,
  openingOf,
  type ObjectTransform,
  type Scene,
  type ScenePreset,
  type Section,
  type SiteDocument,
  type StepPose,
} from '@mirai/site-schema';
import { placement, widePlace } from '@/site-renderer/placement';
import * as sets from '@/templates/scenes';
import type { Device } from './model';

/**
 * Where a change to the 3D goes. A scroll story has one picture per step, a phone has a camera of its
 * own, and the main model is not in the list of objects. The handles on the canvas and the numbers in
 * the inspector both write through here, so they always mean the same place.
 */

const RAD = 180 / Math.PI;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  // Adding zero turns -0 into 0
  return Math.round(v * f) / f + 0;
};

type Changes = Record<string, unknown>;

const REST: ObjectTransform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

type Step = NonNullable<Scene['steps']>[number];

/** Steps count only in a scroll story. Another kind of scene keeps them for later but ignores them. */
export const stepsOf = (scene: Scene): Step[] =>
  scene.preset === 'scroll_explainer' ? (scene.steps ?? []) : [];

/** The step an edit belongs to: the nearest one. Without steps there is only the picture at rest. */
export const stepIndex = (scene: Scene, position: number): number =>
  clamp(Math.round(position), 0, Math.max(0, stepsOf(scene).length - 1));

/** Where an object stands, and how far it is open. A step of a story can change all of it. */
export type Standing = ObjectTransform & { open: number };

function baseOf(scene: Scene, objectId: string): Standing | null {
  if (objectId === scene.id)
    return scene.model ? { ...(scene.model.transform ?? REST), open: 0 } : null;
  const object = scene.objects?.find((o) => o.id === objectId);
  if (!object) return null;
  const { position, rotation, scale } = object;
  return { position, rotation, scale, open: openingOf(object) };
}

/** Where an object stands at a step. A pose holds until a later step changes it. */
export function transformAt(scene: Scene, objectId: string, index: number): Standing | null {
  const base = baseOf(scene, objectId);
  if (!base) return null;
  const out = { ...base };
  for (const s of stepsOf(scene).slice(0, index + 1)) {
    const pose = s.poses?.find((p) => p.objectId === objectId);
    if (pose?.position) out.position = pose.position;
    if (pose?.rotation) out.rotation = pose.rotation;
    if (pose?.scale) out.scale = pose.scale;
    if (pose?.open !== undefined) out.open = pose.open;
  }
  return out;
}

const tidy = (t: Partial<Standing>): Partial<Standing> => {
  const three = (v: number[], digits: number, min: number, max: number) =>
    v.map((x) => clamp(round(x, digits), min, max)) as [number, number, number];
  // 540° and 180° look the same, but only one of them fits into the field
  const turn = (v: number) => (Math.abs(v) > 360 ? v % 360 : v);
  return {
    ...(t.position && { position: three(t.position, 3, -100, 100) }),
    ...(t.rotation && { rotation: three(t.rotation.map(turn), 1, -360, 360) }),
    ...(t.scale && { scale: three(t.scale, 3, 0.01, 50) }),
    ...(t.open !== undefined && { open: clamp(round(t.open, 3), 0, 1) }),
  };
};

/** Changes for `update_scene` that move, turn, scale or open an object at a step. */
export function transformChanges(
  scene: Scene,
  objectId: string,
  index: number,
  change: Partial<Standing>,
): Changes | null {
  const base = baseOf(scene, objectId);
  if (!base) return null;
  const patch = tidy(change);
  const steps = stepsOf(scene);
  const pose = steps[index]?.poses?.find((p) => p.objectId === objectId);
  // The first step shows the object as it is, unless the step says otherwise
  const own = Object.keys(patch).some((k) => pose?.[k as keyof Standing] !== undefined);
  if (steps.length && (index > 0 || own)) {
    const next: StepPose = { ...pose, objectId, ...patch };
    return {
      steps: steps.map((s, i) =>
        i !== index
          ? s
          : {
              ...s,
              poses: pose
                ? s.poses!.map((p) => (p === pose ? next : p))
                : [...(s.poses ?? []), next],
            },
      ),
    };
  }
  if (objectId === scene.id) {
    const { open: _none, ...transform } = { ...base, ...patch };
    return { model: { transform } };
  }
  return {
    objects: scene.objects!.map((o) => (o.id === objectId ? { ...o, ...patch } : o)),
  };
}

/** What a step sets for an object by itself, instead of leaving it as the step before did. */
export function ownPose(scene: Scene, objectId: string, index: number): (keyof Standing)[] {
  const pose = stepsOf(scene)[index]?.poses?.find((p) => p.objectId === objectId);
  return (['position', 'rotation', 'scale', 'open'] as const).filter(
    (k) => pose?.[k] !== undefined,
  );
}

/** Changes for `update_scene` that let an object stay as the step before left it. */
export function withoutPose(
  scene: Scene,
  objectId: string,
  index: number,
  key: keyof Standing,
): Changes {
  return {
    steps: stepsOf(scene).map(({ poses, ...s }, i) => {
      if (i !== index || !poses) return poses ? { ...s, poses } : s;
      const next = poses.flatMap((p) => {
        if (p.objectId !== objectId) return [p];
        const { [key]: _gone, ...rest } = p;
        return Object.keys(rest).length > 1 ? [rest] : [];
      });
      return next.length ? { ...s, poses: next } : s;
    }),
  };
}

export interface CameraView {
  azimuth: number;
  elevation: number;
  distance: number;
  /** How far the picture is moved from where the layout puts it, in percent of the view. */
  shift: [number, number];
}

export function cameraAt(scene: Scene, device: Device, index: number): CameraView {
  const m = device === 'mobile' ? scene.mobile : undefined;
  const step = stepsOf(scene)[index]?.camera;
  const shift = (device === 'mobile' ? m?.shift : (step?.shift ?? scene.camera.shift)) ?? [0, 0];
  if (step)
    return {
      azimuth: step.azimuth,
      elevation: step.elevation,
      distance: step.distance,
      shift: [shift[0], shift[1]],
    };
  const distance = m?.distance ?? scene.camera.distance;
  return {
    azimuth: m?.azimuth ?? scene.camera.azimuth ?? 25,
    elevation: Math.atan2(scene.camera.height, distance) * RAD,
    distance,
    shift: [shift[0], shift[1]],
  };
}

/** Whether the phone looks at the scene from the same height as the computer. Then only one can change it. */
export const sharesElevation = (scene: Scene, device: Device) =>
  device === 'mobile' && !stepsOf(scene).length;

/**
 * Changes for `update_scene` that move the camera. A phone has its own direction and distance, but the
 * height of the camera is the same everywhere.
 */
export function cameraChanges(
  scene: Scene,
  device: Device,
  index: number,
  change: Partial<CameraView>,
): Changes {
  const phone = device === 'mobile';
  const out: Changes = {};
  const { azimuth, elevation, distance } = change;
  const near = distance === undefined ? undefined : clamp(round(distance, 2), 0.3, 50);
  const shift =
    change.shift && (change.shift.map((v) => clamp(round(v, 1), -60, 60)) as [number, number]);
  const steps = stepsOf(scene);
  if (steps.length) {
    const camera = {
      ...(azimuth !== undefined && { azimuth: round(within(azimuth), 1) }),
      ...(elevation !== undefined && { elevation: clamp(round(elevation, 1), -89, 89) }),
      ...(near !== undefined && { distance: near }),
      ...(shift && !phone && { shift }),
    };
    if (Object.keys(camera).length)
      out.steps = steps.map((s, i) =>
        i === index ? { ...s, camera: { ...s.camera, ...camera } } : s,
      );
    if (shift && phone) out.mobile = { shift };
    return out;
  }
  const now = cameraAt(scene, device, 0);
  if (phone)
    return {
      mobile: {
        ...(azimuth !== undefined && { azimuth: round(within(azimuth), 1) }),
        ...(near !== undefined && { distance: near }),
        ...(shift && { shift }),
      },
    };
  const far = near ?? now.distance;
  // The document keeps the height of the camera, people think in angles
  const height =
    elevation === undefined && near === undefined
      ? undefined
      : clamp(round(far * Math.tan(clamp(elevation ?? now.elevation, -85, 85) / RAD), 3), -20, 20);
  return {
    camera: {
      ...(azimuth !== undefined && { azimuth: round(within(azimuth), 1) }),
      ...(near !== undefined && { distance: near }),
      ...(height !== undefined && { height }),
      ...(shift && { shift }),
    },
  };
}

/** Brings an angle into the range of the fields. 370° becomes 10°. */
const within = (deg: number) => (Math.abs(deg) > 360 ? deg % 360 : deg);

/* ---- the steps of a story ---- */

export const MAX_STEPS = 20;

/** A new step after another one: the camera has gone on around the subject by an eighth of a turn. */
export function withStep(
  scene: Scene,
  after: number,
  step: { id: string; caption: string; sectionId?: string },
): Changes {
  const steps = stepsOf(scene);
  const from = steps[after]?.camera ?? {
    azimuth: scene.camera.azimuth ?? 25,
    elevation: round(cameraAt(scene, 'desktop', 0).elevation, 1),
    distance: scene.camera.distance,
  };
  const next: Step = {
    ...step,
    camera: { ...from, azimuth: round(within(from.azimuth + 45), 1) },
  };
  return { steps: [...steps.slice(0, after + 1), next, ...steps.slice(after + 1)] };
}

/**
 * Takes a step out. What it moved stays where it was, so that the later steps look the same as
 * before.
 */
export function withoutStep(scene: Scene, index: number): Changes {
  const steps = stepsOf(scene);
  const gone = steps[index];
  const next = steps[index + 1];
  if (gone?.poses && next) {
    const poses = gone.poses.map((p) => ({
      ...p,
      ...next.poses?.find((x) => x.objectId === p.objectId),
    }));
    const rest = (next.poses ?? []).filter((p) => !poses.some((x) => x.objectId === p.objectId));
    return {
      steps: steps.flatMap((s, i) =>
        i === index ? [] : i === index + 1 ? [{ ...s, poses: [...poses, ...rest] }] : [s],
      ),
    };
  }
  return { steps: steps.filter((_, i) => i !== index) };
}

/** Whether a phone has its own value, and the path that takes it away again. */
export const ownOnPhone = (scene: Scene, key: 'azimuth' | 'distance' | 'shift'): string | null =>
  scene.mobile?.[key] === undefined ? null : `mobile.${key}`;

/* ---- handles ---- */

/**
 * The same orientation written with the angles closest to the ones it had before. Every orientation
 * can be written in several ways, and a drag that jumps from 90° to -270° would fill the fields with
 * numbers nobody entered.
 */
export function nearestAngles(
  angles: readonly number[],
  before: readonly number[],
): [number, number, number] {
  const near = (v: number, to: number) => v + Math.round((to - v) / 360) * 360;
  const [x, y, z] = angles as [number, number, number];
  const ways = [
    [x, y, z],
    [x + 180, 180 - y, z + 180],
  ].map((way) => way.map((v, i) => near(v, before[i]!)));
  const far = (way: number[]) => way.reduce((n, v, i) => n + Math.abs(v - before[i]!), 0);
  const best = far(ways[1]!) + 0.01 < far(ways[0]!) ? ways[1]! : ways[0]!;
  return best.map((v) => round(Math.abs(v) > 360 ? v % 360 : v, 2)) as [number, number, number];
}

type Place = (position: ObjectTransform['position']) => ObjectTransform['position'];

/**
 * The steps after an object was copied: the copy moves through the story beside the original. Null
 * when no step has poses, so that nothing has to be written.
 */
export const stepsWithCopy = (
  scene: Scene,
  id: string,
  copyId: string,
  beside: Place,
): Step[] | null =>
  mapPoses(scene, (poses) =>
    poses.flatMap((p) =>
      p.objectId === id
        ? [p, { ...p, objectId: copyId, ...(p.position && { position: beside(p.position) }) }]
        : [p],
    ),
  );

/** The steps after an object was removed: none of them speaks of it any more. */
export const stepsWithoutObject = (scene: Scene, id: string): Step[] | null =>
  mapPoses(scene, (poses) => poses.filter((p) => p.objectId !== id));

function mapPoses(scene: Scene, change: (poses: StepPose[]) => StepPose[]): Step[] | null {
  if (!scene.steps?.some((x) => x.poses?.length)) return null;
  return scene.steps.map(({ poses, ...x }) => {
    const next = change(poses ?? []);
    return next.length ? { ...x, poses: next } : x;
  });
}

/** What moves by itself, and how: the turntable, the animation of a model and each object. */
function motionsOf(scene: Scene): Map<string, string> {
  const { motion, model, objects = [] } = scene;
  const all: [string, unknown][] = [
    ['turntable', motion.autoRotate && motion.rotateSpeed > 0 && motion],
    [scene.id, model?.animation?.autoplay && model.animation],
    ...objects.flatMap(({ id, motion: own, source }): [string, unknown][] => [
      [id, own],
      [`${id} model`, source.kind === 'model' && source.animation?.autoplay && source.animation],
    ]),
  ];
  return new Map(all.filter(([, how]) => how).map(([id, how]) => [id, JSON.stringify(how)]));
}

/** Whether something moves in another way than before. An object that was just added does not count. */
export function movesAnew(before: Scene, after: Scene): boolean {
  const was = motionsOf(before);
  const objects = (after.objects ?? []).filter((o) => before.objects?.some((b) => b.id === o.id));
  return [...motionsOf({ ...after, objects })].some(([id, how]) => was.get(id) !== how);
}

type Display = Scene['display'];

/** Fixed behind the page, every step needs a section of its own that scrolls over the 3D. */
const canTell = (scene: Scene, sections: Section[]) => stepsOf(scene).length <= sections.length;

/** The places for the 3D on computers and on phones, with the word for each, and the one that the page shows now. */
export function placesOf(scene: Scene, sections: Section[]) {
  const explains = scene.preset === 'scroll_explainer';
  const { desktop, mobile } = scene.display;
  const story = desktop === 'story' || canTell(scene, sections);
  const computers: Display['desktop'][] = explains
    ? ['banner', ...(story ? (['story'] as const) : [])]
    : ['split', 'banner', 'backdrop'];
  // Behind the text an explainer that is not a story has no room for the words of its steps
  const phones: Display['mobile'][] =
    explains && desktop !== 'story' ? ['banner', 'poster'] : ['banner', 'backdrop', 'poster'];
  // What one kind of 3D has above the text, another one has below it. The page knows (placement.ts)
  const named = (place: Display['desktop']) => {
    const display = { desktop: place, mobile: 'banner' as const };
    const below = placement({ ...scene, display }, sections) === 'after';
    return <T extends string>(value: T) => ({
      value,
      word: value === 'banner' && below ? ('below' as const) : value,
    });
  };
  return {
    desktop: {
      // Another kind of 3D may have left a place that this one does not have
      value: computers.includes(desktop) ? desktop : explains ? 'banner' : 'backdrop',
      options: computers.map(named('banner')),
    },
    mobile: {
      value: phones.includes(mobile) ? mobile : 'banner',
      options: phones.map(named(desktop)),
    },
  };
}

const behind = (desktop: Display['desktop']) => desktop === 'backdrop' || desktop === 'story';

/**
 * The changes that put the 3D somewhere else on computers. Phones go along when it moves behind the text or away from it.
 * Where somebody has set the two apart, they stay as they are.
 */
export function placeChanges(scene: Scene, sections: Section[], desktop: Display['desktop']) {
  const { desktop: was, mobile } = scene.display;
  const along = behind(was) !== behind(desktop) && mobile === (behind(was) ? 'backdrop' : 'banner');
  const display = {
    desktop,
    ...(along ? { mobile: behind(desktop) ? 'backdrop' : 'banner' } : {}),
  };
  const steps = stepsOf(scene);
  const at = steps.map((x) => sections.findIndex((s) => s.id === x.sectionId));
  if (desktop !== 'story' || !at.includes(-1)) return { display };
  // A step without a section takes the one below that of the step before it. If another step has that one, all of them
  // are told anew from the top: a story goes down the page
  at.forEach((n, i) => {
    if (n < 0) at[i] = (at[i - 1] ?? -1) + 1;
  });
  const down = at.every((n, i) => n < sections.length && n > (at[i - 1] ?? -1));
  return {
    display,
    steps: steps.map((x, i) => {
      const section = sections[down ? at[i]! : i];
      return section ? { ...x, sectionId: section.id } : x;
    }),
  };
}

/** Whether the height of a scene shows on this kind of screen: only the 3D behind the first section has one. */
export function hasHeight(scene: Scene, sections: Section[], device: Device): boolean {
  if (placement(scene, sections) !== 'backdrop') return false;
  return device === 'mobile' ? scene.display.mobile === 'backdrop' : !widePlace(scene, sections);
}

/**
 * The scene of a page as another kind. Everything that was built stays, and only what the new kind
 * cannot do without comes along. It is worked out from the source, because the words and the settings
 * of a translation would otherwise become those of every language.
 * A room starts without points: nobody knows yet what they would name, or where they would lead.
 */
export function sceneAs(doc: SiteDocument, pageId: string, preset: ScenePreset): Scene | null {
  const page = doc.pages.find((p) => p.id === pageId);
  const scene = page?.scene;
  if (!page || !scene) return null;
  const fresh = createScene(preset, page.title, defaultLang(doc));
  // A story leaves the 3D behind the page, and is one again as long as its steps know their sections. A place that this
  // kind does not have stays in the document (placesOf), and is there on the way back
  const { desktop } = scene.display;
  const told =
    scene.steps?.some((x) => x.sectionId) && canTell({ ...scene, preset }, page.sections);
  const place =
    preset === 'scroll_explainer'
      ? desktop === 'backdrop' && told
        ? 'story'
        : desktop
      : desktop === 'story'
        ? 'backdrop'
        : desktop;
  return {
    ...scene,
    preset,
    motion: { ...scene.motion, ...fresh.motion },
    display: { ...scene.display, desktop: place },
    ...(preset === 'scroll_explainer' && !scene.steps?.length ? { steps: fresh.steps } : {}),
  };
}

export const SETS = [
  'speaker',
  'app',
  'shop',
  'exploded',
  'room',
  'architecture',
  'sculpture',
  'festival',
] as const;

/** A ready-made set for a page. The ones that explain or guide connect to the sections that are already there. */
export function setFor(
  doc: SiteDocument,
  pageId: string,
  key: (typeof SETS)[number],
): sets.SceneDraft {
  const say = sets.sayIn(defaultLang(doc));
  const { sections } = doc.pages.find((p) => p.id === pageId)!;
  // Visitors read these: the headings of the site, not the names that the studio has for its sections
  const all = sections.map(({ id, props }) => ({
    sectionId: id,
    label: oneLine(('heading' in props && props.heading) || ''),
  }));
  if (key === 'room') {
    const named = all.slice(1).filter((x) => x.label);
    return sets.room(say, named.slice(0, 3));
  }
  if (key !== 'exploded') return sets[key](say);
  const words = [
    say(['全体', 'Overview', '전체']),
    say(['分解したところ', 'Taken apart', '분해한 모습']),
    say(['中の部品', 'The parts inside', '안쪽 부품']),
    say(['組み立てたところ', 'Put back together', '다시 조립한 모습']),
  ];
  // The opening of the page takes a step only where there are not enough other sections
  const told = all.slice(all.length > 4 ? 1 : 0).slice(0, 4);
  if (told.length === 4)
    return sets.exploded(
      say,
      told.map((x) => x.sectionId),
      told.map((x, i) => x.label || words[i]!),
    );
  // Too few sections for its steps: the 3D gets a place of its own, with the words beside it
  return { ...sets.exploded(say, [], words), display: { desktop: 'banner', mobile: 'banner' } };
}
