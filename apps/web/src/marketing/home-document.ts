/**
 * The first view of the landing page, as a site made with voxigon.
 *
 * The page draws it with the renderer of the published sites, the editor on the page opens it, and
 * `pnpm stills:build home` draws its pictures. So the visitor edits exactly what they just saw.
 */
import {
  createSection,
  createStarterDocument,
  type Page,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import type { UiLocale } from '@/i18n/locales';
import { inLanguage } from '@/lib/public-pages';
import { TEXTS } from './texts';

/** The solid that is selected when the page opens. */
export const HOME_OBJECT = 'obj_voxigon0001';
export const HOME_SECTION = 'sec_hero000001';

export function homeDocument(lang: UiLocale): SiteDocument {
  const { stage, header } = TEXTS[lang];
  const doc = createStarterDocument({ name: 'voxigon', lang });
  const scene: Page['scene'] = {
    id: 'scn_voxigon0001',
    preset: 'product_turntable',
    alt: stage.alt,
    display: { desktop: 'backdrop', mobile: 'backdrop' },
    camera: { fov: 24, distance: 5.6, height: 0, azimuth: 0, shift: [12, 0] },
    lighting: { preset: 'noir', intensity: 1, angle: 40, follow: true },
    stage: { shadow: 'none' },
    motion: { autoRotate: false, rotateSpeed: 0, scrollLinked: false },
    background: { color: '#000000' },
    objects: [
      {
        id: HOME_OBJECT,
        source: { kind: 'catalog', key: 'voxigon' },
        position: [0, 0, 0],
        rotation: [9, -29, 0],
        scale: [1, 1, 1],
        open: 0.35,
        material: { kind: 'obsidian' },
      },
    ],
    mobile: { quality: 'medium', distance: 7, azimuth: 0 },
  };
  const hero: Section = {
    ...(createSection('hero', lang) as Extract<Section, { type: 'hero' }>),
    id: HOME_SECTION,
    style: {
      valign: 'end',
      align: 'start',
      minHeight: 100,
      width: 1600,
      padBottom: 72,
      mobile: { valign: 'end', minHeight: 100 },
    },
    props: {
      heading: stage.heading,
      subheading: stage.sub,
      primaryCta: {
        label: header.start,
        action: { type: 'url', href: `https://voxigon.example${inLanguage(lang, '/signup')}` },
      },
    },
  };
  return {
    ...doc,
    theme: {
      ...doc.theme,
      colors: {
        primary: '#ffffff',
        secondary: '#ffffff',
        background: '#000000',
        surface: '#0c0c0c',
        text: '#ffffff',
        mutedText: '#a8a8a8',
      },
      typography: {
        headingFont: 'gothic',
        bodyFont: 'gothic',
        baseSize: 17,
        headingWeight: 700,
        headingTracking: -0.02,
        headingScale: 1.5,
      },
      radius: 32,
    },
    navigation: { items: [] },
    pages: [{ ...doc.pages[0]!, title: 'voxigon', sections: [hero], scene }],
  };
}
