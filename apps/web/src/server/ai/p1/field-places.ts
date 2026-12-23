import { SectionStyle, type SiteDocument } from '@mirai/site-schema';
import type { FieldKind } from './edit-request';

/**
 * Where each field lives in a site. The same table says what a protected field covers, what a request may not add or
 * remove, and which fields a changed path belongs to. A place covers everything under it, and `[]` stands for any element
 * of a list with ids.
 *
 * field-places.test.ts walks the schema: a path without a field has to be listed there, and a color, a picture or a link in
 * the wrong field fails. A new part of the document can't be left out of what a customer asks to keep.
 */
const SECTION = 'pages[].sections[]';
const SCENE = 'pages[].scene';
const props = (...keys: string[]) => keys.map((k) => `${SECTION}.props.${k}`);
const style = (...keys: string[]) => keys.map((k) => `${SECTION}.style.${k}`);
const scene = (...keys: string[]) => keys.map((k) => `${SCENE}.${k}`);
/** The buttons of the sections. What an extension block shows in its place has a button of the same kind */
const BUTTONS = ['primaryCta', 'secondaryCta', 'primary', 'secondary', 'fallback.link'];
/** Room, width and size. The background and the color of the text are pictures and colors */
const ROOM = Object.keys(SectionStyle.shape).filter((k) => k !== 'background' && k !== 'color');

/** The order counts: a path of several fields is named by the first one */
export const FIELD_PLACES: Record<FieldKind, readonly string[]> = {
  scene: [SCENE],
  heading: props('heading', 'fallback.heading'),
  subheading: props('subheading', 'eyebrow'),
  // The texts of the items belong to the items
  body: [
    ...props('body', 'subheading', 'eyebrow', 'note', 'overlays[].text', 'fallback.text'),
    ...scene('steps[].caption', 'hotspots[].label'),
  ],
  // The button that sends a form is a button and a part of the form
  ctaLabel: props(...BUTTONS.map((k) => `${k}.label`), 'submitLabel'),
  ctaAction: [...props(...BUTTONS.map((k) => `${k}.action`)), ...scene('hotspots[].target')],
  items: props('items', 'rows'),
  form: props('fields', 'purpose', 'submitLabel', 'successMessage'),
  theme: [
    'theme',
    ...style('background.color', 'color'),
    // A badge is filled with the main color, a note is only text
    ...props('overlays[].tone'),
    ...scene('background', 'stage.glow', 'model.material.color', 'objects[].material.color'),
  ],
  image: [
    'theme.logo',
    'theme.icon',
    ...style('background.asset', 'background.dim'),
    ...props('media', 'images', 'items[].image'),
    ...scene('fallbackImage', 'objects[].image'),
  ],
  // Where things stand: also the texts on the picture and the area of the 3D scene
  layout: [
    `${SECTION}.layout`,
    ...style(...ROOM),
    ...props('overlays[].box', 'overlays[].mobileBox'),
    ...scene('display'),
  ],
  pageTitle: ['pages[].title'],
  navigation: ['navigation.items'],
  slug: ['pages[].slug'],
  seo: ['pages[].seo', 'pages[].description'],
  // The price of a product is somewhere in the texts: there is no place to hold
  price: [],
};

/**
 * One word can cover more than its field: "the spacing" is also the room of the sections, "the links" are also those of the
 * menu. Only for what is kept. To add an item to the menu is not to add a button
 */
export const WORD_PLACES: { field: FieldKind; word: RegExp; places: readonly string[] }[] = [
  { field: 'theme', word: /背景|\bbackground\b|배경/i, places: style('background') },
  {
    field: 'theme',
    word: /余白|サイズ|デザイン|スタイル|\b(?:size|spacing|padding|margins?|design|style)\b|크기|여백|디자인|스타일/i,
    places: [`${SECTION}.style`],
  },
  {
    field: 'pageTitle',
    word: /メニュー|タブ|\b(?:menu|tab|nav(?:igation)?)\b|메뉴|탭/i,
    places: ['navigation.items[].label'],
  },
  {
    field: 'ctaAction',
    word: /^(?!.*(?:ボタン|CTA|button|버튼)).*(?:リンク|行き先|遷移先|飛び先|link|destination|링크|이동|연결)/i,
    places: ['navigation.items[].pageId', ...props('items[].pageId')],
  },
];

const under = (path: string, place: string) =>
  path === place || path.startsWith(`${place}.`) || path.startsWith(`${place}[`);

/** The fields that a path of the document belongs to. A button or the look of a section as a whole belongs to all its parts */
export function fieldsOfPath(path: string): FieldKind[] {
  const place = path.replace(/\[[^\]]*\]/g, '[]');
  // "none" shows the color behind the section
  if (place === `${SECTION}.style.background.kind`) return ['theme'];
  const all = Object.entries(FIELD_PLACES) as [FieldKind, readonly string[]][];
  const found = all.filter(([, places]) => places.some((p) => under(place, p)));
  const whole = !found.length && /^pages\[\]\.sections\[\]\.(?:props\.|style\b)/.test(place);
  return (whole ? all.filter(([, places]) => places.some((p) => under(p, place))) : found).map(
    ([f]) => f,
  );
}

/** Places in one site, by the ids of its pages, sections and list elements. A place can be without a value */
export function pathsAt(doc: SiteDocument, places: readonly string[]): string[] {
  return places.flatMap((place) => {
    let at: { path: string; value: unknown }[] = [{ path: '', value: doc }];
    for (const key of place.split('.')) {
      const name = key.replace('[]', '');
      at = at.flatMap(({ path, value }) => {
        if (!value || typeof value !== 'object') return [];
        const next = { path: path ? `${path}.${name}` : name, value: Reflect.get(value, name) };
        if (name === key) return [next];
        return (Array.isArray(next.value) ? (next.value as { id: string }[]) : []).map((x) => ({
          path: `${next.path}[${x.id}]`,
          value: x,
        }));
      });
    }
    return at.map((x) => x.path);
  });
}

/** The places of a field in one site */
export const placesOf = (doc: SiteDocument, field: FieldKind): string[] =>
  pathsAt(doc, FIELD_PLACES[field]);
