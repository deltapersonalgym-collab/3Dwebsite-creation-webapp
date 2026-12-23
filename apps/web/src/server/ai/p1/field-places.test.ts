import { AssetRef, Color, CtaAction, SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { contractViolations, resolveEditContract, type EditContract } from './contract';
import type { FieldKind } from './edit-request';
import { FIELD_PLACES, fieldsOfPath, WORD_PLACES } from './field-places';
import { editIntent } from './intent';

/**
 * The table of the places against the schema. "Everything except the colors" keeps only the colors that the table knows: a color
 * that is added to the document later has to fail here first.
 */

type Loc = 'ja' | 'en' | 'ko';
const LANGS: Loc[] = ['ja', 'en', 'ko'];
type Schema = { _zod: { def: { type: string } & Record<string, unknown> } };

/** The schema inside `optional`, `default`, `lazy` and the like */
function inner(schema: Schema): Schema {
  const d = schema._zod.def;
  const next = d.type === 'lazy' ? (d.getter as () => Schema)() : d.type === 'pipe' ? d.in : null;
  const found = (next ?? d.innerType) as Schema | undefined;
  return found ? inner(found) : schema;
}
const partsOf = (d: Record<string, unknown>) => Object.entries(d.shape as Record<string, Schema>);

/** Every path of the schema (`[]`: an element of a list, `{}`: a value of a record) */
function walk(schema: Schema, path: string, see: (path: string, s: Schema) => void) {
  const s = inner(schema);
  const d = s._zod.def;
  see(path, s);
  if (d.type === 'object')
    for (const [key, part] of partsOf(d)) walk(part, path ? `${path}.${key}` : key, see);
  if (d.type === 'array') walk(d.element as Schema, `${path}[]`, see);
  if (d.type === 'record') walk(d.valueType as Schema, `${path}{}`, see);
  if (d.type === 'union') for (const option of d.options as Schema[]) walk(option, path, see);
}
const ROOT = SiteDocument as unknown as Schema;
const schemas = new Map<string, Schema[]>();
walk(ROOT, '', (path, s) => schemas.set(path, [...(schemas.get(path) ?? []), s]));
const isLeaf = (s: Schema) => !['object', 'array', 'record', 'union'].includes(s._zod.def.type);
const leaves = [...schemas].filter(([, list]) => list.some(isLeaf)).map(([path]) => path);
const having = (schema: unknown) =>
  [...schemas].filter(([, list]) => list.includes(schema as Schema)).map(([path]) => path);

/** What no request can name as something to keep */
const WITHOUT_FIELD = [
  // What a thing is
  'schemaVersion',
  'pages[].id',
  'pages[].kind',
  'pages[].sections[].id',
  'pages[].sections[].type',
  'pages[].sections[].factKeys[]',
  'pages[].sections[].props.overlays[].id',
  // The settings of the site have a screen of their own
  'meta.name',
  'meta.locale',
  'meta.timezone',
  'meta.currency',
  'meta.languages[].lang',
  'meta.languages[].publish',
  // Of a block of an extension, the pipeline accepts only another text in its place
  'pages[].sections[].props.extensionId',
  'pages[].sections[].props.blockId',
  'pages[].sections[].props.name',
  'pages[].sections[].props.settings{}',
  // A translation is held with its text
  'translations{}{}.v',
  'translations{}{}.v[]',
  'translations{}{}.s',
  'translations{}{}.h',
  'glossary[].id',
  'glossary[].term',
  'glossary[].mode',
  'glossary[].translations{}',
];

describe('every place of the schema has its field', () => {
  it('a path without a field is listed here', () => {
    expect(leaves.length).toBeGreaterThan(200);
    expect(leaves.filter((p) => !fieldsOfPath(p).length).sort()).toEqual(WITHOUT_FIELD.toSorted());
  });

  it.each<[string, unknown, FieldKind, string[]]>([
    ['color', Color, 'theme', []],
    ['link of a button', CtaAction, 'ctaAction', []],
    // These two are 3D models
    [
      'picture',
      AssetRef,
      'image',
      ['pages[].scene.model.asset', 'pages[].scene.objects[].source.asset'],
    ],
  ])('every %s belongs to its field', (_name, schema, field, except) => {
    const paths = having(schema);
    expect(paths.length).toBeGreaterThan(5);
    expect(paths.filter((p) => !fieldsOfPath(p).includes(field))).toEqual(except);
  });

  it('every place of the table is in the schema', () => {
    const places = [...Object.values(FIELD_PLACES), ...WORD_PLACES.map((w) => w.places)].flat();
    expect(places.filter((p) => !schemas.has(p))).toEqual([]);
  });
});

/** A value with every part of the schema in it, and one element for each kind that a list can hold. `turn` picks the next option */
function fill(schema: Schema, key: string, turn: number, ids: () => number): unknown {
  const s = inner(schema);
  const d = s._zod.def;
  const next = (x: unknown, k = key) => fill(x as Schema, k, turn, ids);
  switch (d.type) {
    case 'object':
      return Object.fromEntries(partsOf(d).map(([k, part]) => [k, next(part, k)]));
    case 'array': {
      const element = inner(d.element as Schema)._zod.def;
      return element.type === 'union'
        ? (element.options as Schema[]).map((x) => next(x))
        : [next(d.element)];
    }
    case 'tuple':
      return (d.items as Schema[]).map((x) => next(x));
    case 'union': {
      const options = d.options as Schema[];
      return next(options[turn % options.length]);
    }
    case 'record':
      return {};
    case 'literal':
      return (d.values as unknown[])[0];
    case 'enum':
      return Object.values(d.entries as object)[0];
    case 'number':
      return 1;
    case 'boolean':
      return false;
    default:
      return s === (Color as unknown) ? '#112233' : key === 'id' ? `id_${ids()}` : key;
  }
}
type Holder = Record<string, unknown>;
type Node = { path: string; place: string; at: Holder; key: string; leaf: boolean };
/** All values of a document by path, like the contract reads them: the elements of a list by their ids */
function nodesOf(at: Holder, path = ''): Node[] {
  return Object.keys(at).flatMap((key) => {
    const value = at[key];
    const here = Array.isArray(at)
      ? `${path}[${(value as { id: string }).id}]`
      : path
        ? `${path}.${key}`
        : key;
    const deep =
      !!value &&
      typeof value === 'object' &&
      (!Array.isArray(value) || value.some((x) => (x as Holder | null)?.id));
    const node = { path: here, place: here.replace(/\[[^\]]*\]/g, '[]'), at, key, leaf: !deep };
    return [node, ...(deep ? nodesOf(value as Holder, here) : [])];
  });
}
const other = (v: unknown): unknown =>
  typeof v === 'number'
    ? v + 1
    : typeof v === 'boolean'
      ? !v
      : Array.isArray(v)
        ? [...v, other(v[0])]
        : v === '#112233'
          ? '#445566'
          : `${String(v)}x`;

/** Full documents. The later ones have the other options of a background, a link and so on */
const docs = [0, 1, 2, 3, 4].map((turn) => {
  let n = 0;
  return fill(ROOT, '', turn, () => ++n) as SiteDocument;
});
/** The document with one value changed or removed */
function edited(doc: SiteDocument, path: string, change: 'change' | 'remove'): SiteDocument {
  const after = structuredClone(doc);
  const { at, key } = nodesOf(after as unknown as Holder).find((n) => n.path === path)!;
  if (change === 'change') at[key] = other(at[key]);
  else if (Array.isArray(at)) at.splice(Number(key), 1);
  else delete at[key];
  return after;
}

function contractOf(doc: SiteDocument, t: string, loc: Loc): EditContract {
  const r = resolveEditContract(editIntent(t, doc), {
    userScope: ['site'],
    allowedPaths: null,
    focus: ['site'],
    located: ['site'],
    doc,
    responseLocale: loc,
    contentLocale: loc,
  });
  if ('question' in r) throw new Error(`${t}: ${r.reason}`);
  return r.contract;
}
const refused = (c: EditContract, before: SiteDocument, after: SiteDocument) =>
  contractViolations(c, before, after).length > 0;

const ALL_BUT = {
  ja: (x: string) => `${x}以外を全部変えて`,
  en: (x: string) => `Change everything except the ${x}`,
  ko: (x: string) => `${x} 빼고 전부 바꿔 주세요`,
};
const WORDS: [FieldKind, ja: string, en: string, ko: string][] = [
  ['heading', '見出し', 'headings', '제목'],
  ['subheading', '小見出し', 'subheadings', '부제목'],
  ['body', '本文', 'body text', '본문'],
  ['ctaLabel', 'ボタンの文言', 'button labels', '버튼 문구'],
  ['ctaAction', 'ボタンのリンク先', 'button links', '버튼 링크'],
  ['items', '項目', 'items', '항목'],
  ['form', 'フォーム', 'form', '양식'],
  ['theme', '配色', 'colors', '색상'],
  ['image', '画像', 'images', '이미지'],
  ['layout', 'レイアウト', 'layout', '레이아웃'],
  ['pageTitle', 'ページのタイトル', 'page titles', '페이지 제목'],
  ['navigation', 'メニュー', 'menu', '메뉴'],
  ['seo', 'SEO', 'SEO', 'SEO'],
  ['scene', '3D', '3D', '3D'],
];

const within = (path: string, parent: string) =>
  path === parent || path.startsWith(`${parent}.`) || path.startsWith(`${parent}[`);
/** What a part of the 3D scene brings along goes with it: "Remove the 3D scene and keep the colors" isn't a contradiction */
const COMES_ALONG: FieldKind[] = ['theme', 'layout', 'body', 'ctaAction'];
/** No site is without them */
const REQUIRED = ['theme', 'navigation', 'navigation.items', 'pages', 'pages[].sections', 'meta'];
const SCENE_PART = /^pages\[\]\.scene(?:\.(?:model|(?:objects|steps|hotspots)(?:\[\])?))?$/;

describe('P1-C-009: what is kept is kept in every place', () => {
  it.each(WORDS)('%s ("%s", "%s", "%s")', (field, ...words) => {
    const seen = new Set<string>();
    for (const doc of docs) {
      const [contract, ...same] = LANGS.map((loc, i) =>
        contractOf(doc, ALL_BUT[loc](words[i]!), loc),
      );
      expect(contract!.protect).toEqual([field]);
      for (const c of same) expect(c).toEqual(contract);

      const nodes = nodesOf(doc as unknown as Holder);
      const kept = nodes.filter((n) => n.leaf && fieldsOfPath(n.place).includes(field));
      for (const n of nodes) {
        const held = kept.some((k) => within(k.path, n.path));
        if (seen.has(`${n.place} ${held}`) || REQUIRED.includes(n.place)) continue;
        seen.add(`${n.place} ${held}`);
        // To hide a section or to replace an element takes away what it holds
        const holds = /\.(?:hidden|id|kind)$/.test(n.place);
        if (n.leaf && (held || (!holds && fieldsOfPath(n.place).length)))
          expect(refused(contract!, doc, edited(doc, n.path, 'change')), `another ${n.place}`).toBe(
            held,
          );
        const along = SCENE_PART.test(n.place) && COMES_ALONG.includes(field);
        if (held || /\]$/.test(n.place))
          expect(refused(contract!, doc, edited(doc, n.path, 'remove')), `no ${n.place}`).toBe(
            held && !along,
          );
      }
    }
    for (const place of FIELD_PLACES[field])
      if (!REQUIRED.includes(place)) expect(seen, place).toContain(`${place} true`);
  });
});

const ADD_NONE = {
  ja: (x: string) => `${x}は追加しないで、ほかは全部変えて`,
  en: (x: string) => `Don't add ${x}, change everything else`,
  ko: (x: string) => `${x}은 추가하지 말고 전부 바꿔 주세요`,
};
describe('P1-C-009: what may not be added is new in no place', () => {
  it.each(WORDS)('%s ("%s", "%s", "%s")', (field, ...words) => {
    for (const doc of docs) {
      const [contract, ...same] = LANGS.map((loc, i) =>
        contractOf(doc, ADD_NONE[loc](words[i]!), loc),
      );
      expect(contract!.prohibitNew).toEqual([field]);
      for (const c of same) expect(c).toEqual(contract);
      for (const n of nodesOf(doc as unknown as Holder))
        if (FIELD_PLACES[field].includes(n.place) && !REQUIRED.includes(n.place))
          expect(refused(contract!, edited(doc, n.path, 'remove'), doc), `a ${n.place}`).toBe(true);
    }
  });
});

describe('P1-C-009: a word can cover more than its field', () => {
  const SECTION = 'pages[].sections[]';
  it.each<[ja: string, en: string, ko: string, places: string[]]>([
    [
      '余白',
      'spacing',
      '여백',
      ['theme.spacing', `${SECTION}.style.padTop`, `${SECTION}.style.gap`],
    ],
    ['背景', 'background', '배경', ['theme.colors.background', `${SECTION}.style.background`]],
    ['メニューの名前', 'menu labels', '메뉴 이름', ['navigation.items[].label']],
    [
      'リンク先',
      'links',
      '링크',
      [
        `${SECTION}.props.primaryCta.action`,
        `${SECTION}.props.items[].pageId`,
        'navigation.items[].pageId',
      ],
    ],
    [
      '文章',
      'text',
      '텍스트',
      [
        'heading',
        'eyebrow',
        'items[].title',
        'fields[].label',
        'images[].caption',
        'overlays[].text',
      ].map((k) => `${SECTION}.props.${k}`),
    ],
  ])('"%s", "%s", "%s"', (ja, en, ko, places) => {
    const words = { ja, en, ko };
    for (const loc of LANGS)
      for (const doc of docs) {
        const contract = contractOf(doc, ALL_BUT[loc](words[loc]), loc);
        const nodes = nodesOf(doc as unknown as Holder);
        for (const place of places) {
          const found = nodes.filter((n) => n.leaf && within(n.place, place));
          expect(found.length, place).toBeGreaterThan(0);
          for (const n of found)
            expect(
              refused(contract, doc, edited(doc, n.path, 'change')),
              `${loc}: another ${n.path}`,
            ).toBe(true);
        }
      }
  });
});
