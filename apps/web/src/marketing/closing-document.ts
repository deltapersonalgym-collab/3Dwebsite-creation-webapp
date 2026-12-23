/**
 * The end of the front page. The solid of the first view comes back, in white: while the last part
 * scrolls in, its halves close and turn to the front, and what stands there is the sign of voxigon.
 */
import {
  createSection,
  createStarterDocument,
  type Scene,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import type { UiLocale } from '@/i18n/locales';
import { HOME_SIGNUP, HOME_TRY, homeTheme } from './home-document';
import { TEXTS } from './texts';

const SOLID = 'obj_closing0001';

export function closingDocument(lang: UiLocale, known = false): SiteDocument {
  const { closing, header, stage } = TEXTS[lang];
  const doc = createStarterDocument({ name: 'voxigon', lang });
  const section: Section = {
    ...(createSection('cta', lang) as Extract<Section, { type: 'cta' }>),
    id: 'sec_closing0001',
    style: {
      width: 1920,
      minHeight: 100,
      align: 'center',
      textAlign: 'center',
      valign: 'end',
      padBottom: 104,
      mobile: { valign: 'end', minHeight: 100 },
    },
    props: {
      heading: closing.heading,
      // Visitors with an account have the editor in there
      ...(!known && {
        body: closing.text,
        secondary: { label: stage.openEditor, action: { type: 'page', pageId: HOME_TRY } },
      }),
      primary: {
        label: known ? header.workspace : header.start,
        action: { type: 'page', pageId: HOME_SIGNUP },
      },
    },
  };
  const turned: [number, number, number] = [16, -62, -10];
  const scene: Scene = {
    id: 'scn_closing0001',
    preset: 'scroll_explainer',
    alt: closing.alt,
    display: { desktop: 'backdrop', mobile: 'backdrop' },
    camera: { fov: 24, distance: 7.4, height: 0 },
    lighting: { preset: 'studio', intensity: 1.05, angle: -20, follow: true },
    stage: { shadow: 'none' },
    motion: { autoRotate: false, rotateSpeed: 0, scrollLinked: false },
    background: { color: '#000000' },
    objects: [
      {
        id: SOLID,
        source: { kind: 'catalog', key: 'voxigon' },
        position: [0, 0, 0],
        rotation: turned,
        scale: [1, 1, 1],
        open: 1,
        material: { kind: 'satin', color: '#f4f4f4' },
      },
    ],
    steps: [
      {
        id: 'itm_closing0001',
        caption: closing.heading,
        camera: { azimuth: 0, elevation: 0, distance: 10.5 },
        poses: [{ objectId: SOLID, rotation: turned, open: 1 }],
      },
      {
        id: 'itm_closing0002',
        caption: closing.heading,
        camera: { azimuth: 0, elevation: 0, distance: 7.4 },
        poses: [{ objectId: SOLID, rotation: [0, 0, 0], open: 0 }],
      },
    ],
    mobile: { quality: 'medium' },
  };
  const page = (id: string) => ({
    id,
    kind: 'contact' as const,
    slug: id.slice(3, 9),
    title: 'voxigon',
    sections: [],
  });
  return {
    ...doc,
    theme: homeTheme(doc.theme),
    navigation: { items: [] },
    pages: [
      { ...doc.pages[0]!, id: 'pg_closing00001', title: 'voxigon', sections: [section], scene },
      page(HOME_SIGNUP),
      page(HOME_TRY),
    ],
  };
}
