/**
 * The part of the front page in which a picture of the visitor lands on four objects, one after the
 * other. It is a story like those that customers build: sections that scroll over one scene, and the
 * places of the objects at each of them.
 */
import {
  createSection,
  createStarterDocument,
  MATERIAL_KEYS,
  OBJECT_CATALOG,
  type Scene,
  type SceneObject,
  type Section,
  type SiteDocument,
  type StepPose,
} from '@mirai/site-schema';
import type { UiLocale } from '@/i18n/locales';
import { homeTheme } from './home-document';
import { PICTURE } from './picture';
import { fill, TEXTS } from './texts';

type Triple = [number, number, number];

/** In scene units, between one object and the next: about the height of the view. */
const APART = 3.8;

interface Stop {
  key: 'phone' | 'laptop' | 'frame' | 'can';
  scale: number;
  /** How it stands when its section is read. */
  turn: Triple;
  /** How much it turns while it comes and goes. */
  spin: Triple;
  material: SceneObject['material'];
  /** Distance of the camera. */
  away: number;
  lift?: number;
}

const STOPS: Stop[] = [
  {
    key: 'phone',
    scale: 1.32,
    turn: [-4, -26, 5],
    spin: [8, 70, 8],
    material: { kind: 'satin', color: '#2b2b2e' },
    away: 8.2,
  },
  {
    key: 'laptop',
    scale: 1.04,
    turn: [12, -26, 0],
    spin: [10, 36, 0],
    material: { kind: 'satin', color: '#c4c5c8' },
    away: 8.2,
    lift: 0.12,
  },
  {
    key: 'frame',
    scale: 1.26,
    turn: [0, -28, 0],
    spin: [-8, -52, -4],
    material: { kind: 'satin', color: '#e9e7e2' },
    away: 8.2,
  },
  {
    key: 'can',
    scale: 1.24,
    turn: [14, -8, -12],
    spin: [16, 150, -14],
    material: { kind: 'chrome' },
    away: 8.2,
  },
];

const objectId = (i: number) => `obj_picture00${i + 1}`;
const sectionId = (i: number) => `sec_picture00${i + 1}`;

/** Where every object is while the section `at` is read: the later ones wait below. */
function poses(at: number): StepPose[] {
  return STOPS.map(({ turn, spin, lift = 0, key }, i) => {
    const d = Math.max(-1, Math.min(1, i - at));
    return {
      objectId: objectId(i),
      position: [0, lift - (i - at) * APART, 0],
      rotation: turn.map((v, axis) => v + d * spin[axis]!) as Triple,
      ...(key === 'laptop' ? { open: d > 0 ? 0 : 1 } : {}),
    };
  });
}

/** What the texts of the front page say about the catalog. */
export const COUNTS = {
  objects: Object.keys(OBJECT_CATALOG).length,
  printable: Object.values(OBJECT_CATALOG).filter((o) => o.imageAspect).length,
  materials: MATERIAL_KEYS.length,
};

export function picturesDocument(lang: UiLocale): SiteDocument {
  const { pictures } = TEXTS[lang];
  const words = [pictures, pictures.steps.laptop, pictures.steps.frame, pictures.steps.can];
  const doc = createStarterDocument({ name: 'voxigon', lang });
  const theme = homeTheme(doc.theme);
  const sections = words.map(
    ({ heading, text }, i): Section => ({
      ...(createSection('text', lang) as Extract<Section, { type: 'text' }>),
      id: sectionId(i),
      style: { width: 1920, minHeight: 100, headingScale: i ? 0.62 : 0.79 },
      props: { heading, body: fill(text, COUNTS) },
    }),
  );
  const scene: Scene = {
    id: 'scn_pictures0001',
    preset: 'scroll_explainer',
    alt: pictures.alt,
    display: { desktop: 'story', mobile: 'backdrop' },
    camera: { fov: 26, distance: STOPS[0]!.away, height: 0 },
    lighting: { preset: 'studio', intensity: 1, follow: true },
    stage: { shadow: 'none' },
    motion: { autoRotate: false, rotateSpeed: 0, scrollLinked: true },
    background: { color: '#000000' },
    objects: STOPS.map(({ key, scale, material }, i) => ({
      id: objectId(i),
      source: { kind: 'catalog', key },
      position: poses(0)[i]!.position!,
      rotation: poses(0)[i]!.rotation!,
      scale: [scale, scale, scale],
      ...(material ? { material } : {}),
      ...(key === 'laptop' ? { open: 0 } : {}),
      image: PICTURE,
    })),
    steps: STOPS.map(({ away }, i) => ({
      id: `itm_picture00${i + 1}`,
      sectionId: sectionId(i),
      caption: words[i]!.heading.replace(/\n/g, lang === 'en' ? ' ' : ''),
      camera: { azimuth: 0, elevation: 4, distance: away },
      poses: poses(i),
    })),
    mobile: { quality: 'medium' },
  };
  return {
    ...doc,
    theme,
    navigation: { items: [] },
    pages: [{ ...doc.pages[0]!, id: 'pg_pictures0001', title: 'voxigon', sections, scene }],
  };
}
