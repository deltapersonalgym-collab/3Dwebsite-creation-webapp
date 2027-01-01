/**
 * The first view of the landing page, as a site made with voxigon.
 *
 * The page draws it with the renderer of the published sites, the editor on the page opens it, and
 * `pnpm stills:build home` draws its pictures. So the visitor edits exactly what they just saw. What
 * comes below the first view is only seen in the editor, and says what can be tried there.
 */
import {
  createSection,
  createStarterDocument,
  MATERIAL_KEYS,
  type FontFamily,
  type Page,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import type { UiLocale } from '@/i18n/locales';
import { fill, TEXTS } from './texts';

/** The solid that is selected when the page opens. */
export const HOME_OBJECT = 'obj_voxigon0001';
export const HOME_SECTION = 'sec_hero000001';
const HOME_TIPS = 'sec_tips000001';
/** Where the buttons of the first view lead. The landing page has real addresses for both. */
export const HOME_SIGNUP = 'pg_signup00001';
export const HOME_TRY = 'pg_try00000001';

/** The look of voxigon's own pages. */
export const homeTheme = (base: SiteDocument['theme']): SiteDocument['theme'] => ({
  ...base,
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
  radius: 10,
});

/** The typefaces that the headlines of these pages are cut from (scripts/build-fonts.ts), with all their letters. */
const HEADING_FONT: Record<UiLocale, FontFamily> = { ja: 'seed', en: 'wide', ko: 'wide' };

/** `ai`: the first view has the field where a site is asked for. It takes more room than the buttons (home.css). */
export function homeDocument(lang: UiLocale, ai = false): SiteDocument {
  const { stage, header, site } = TEXTS[lang];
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
      minHeight: 100,
      // Up to very wide windows the text starts at the same edge as the logo
      width: 1920,
      padBottom: ai ? 140 : 72,
      mobile: { valign: 'end', minHeight: 100 },
    },
    props: {
      heading: (ai ? stage.brief : stage).heading,
      subheading: (ai ? stage.brief : stage).sub,
      primaryCta: {
        label: header.start,
        action: { type: 'page', pageId: HOME_SIGNUP },
      },
      secondaryCta: {
        label: stage.openEditor,
        action: { type: 'section', sectionId: HOME_TIPS },
      },
    },
  };
  const tips: Section = {
    ...(createSection('features', lang) as Extract<Section, { type: 'features' }>),
    id: HOME_TIPS,
    style: { width: 1920, variant: 'columns', padTop: 96, padBottom: 128 },
    props: {
      heading: site.heading,
      items: Object.values(site.items).map((item, i) => ({
        id: `itm_tip${String(i + 1).padStart(6, '0')}`,
        title: item.heading,
        body: fill(item.body, { materials: MATERIAL_KEYS.length }),
      })),
    },
  };
  const form: Section = {
    ...(createSection('contact_form', lang) as Extract<Section, { type: 'contact_form' }>),
    id: 'sec_form000001',
    props: {
      heading: site.signup,
      purpose: 'inquiry',
      fields: [
        { id: 'fld_name000001', name: 'name', label: site.name, type: 'text', required: true },
        { id: 'fld_email00001', name: 'email', label: site.email, type: 'email', required: true },
      ],
      submitLabel: site.send,
      successMessage: site.sent,
    },
  };
  const theme = homeTheme(doc.theme);
  return {
    ...doc,
    theme: { ...theme, typography: { ...theme.typography, headingFont: HEADING_FONT[lang] } },
    navigation: { items: [] },
    pages: [
      { ...doc.pages[0]!, id: 'pg_home000001', title: site.home, sections: [hero, tips], scene },
      { id: HOME_SIGNUP, kind: 'contact', slug: 'signup', title: site.signup, sections: [form] },
    ],
  };
}

/**
 * The document with nothing but the first view of its first page, as the landing page shows it. To
 * visitors with an account the main button says what it does for them.
 */
export function firstView(
  doc: SiteDocument,
  { lang, known }: { lang: UiLocale; known: boolean },
): SiteDocument {
  const [home] = doc.pages as [Page];
  const { header } = TEXTS[lang];
  const sections = home.sections.slice(0, 1).map((section): Section => {
    if (section.type !== 'hero') return section;
    const props = { ...section.props };
    const { primaryCta: first, secondaryCta: second } = props;
    if (known && first?.label === header.start)
      props.primaryCta = { ...first, label: header.workspace };
    // What the button leads to lies in the part that is left out here
    if (second?.action.type === 'section')
      props.secondaryCta = { ...second, action: { type: 'page', pageId: HOME_TRY } };
    return { ...section, props };
  });
  return { ...doc, pages: [{ ...home, sections }] };
}
