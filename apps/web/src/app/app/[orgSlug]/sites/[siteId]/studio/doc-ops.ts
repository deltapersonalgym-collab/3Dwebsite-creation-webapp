import {
  clone,
  defaultLang,
  newId,
  siteLangs,
  type Cta,
  type EditOp,
  type Page,
  type Section,
  type SiteDocument,
  type SiteLang,
  type TranslationEntry,
} from '@mirai/site-schema';
import { BUTTON_PATH, fieldChanges, IMAGE_PATH, ITEM_PATH, textFieldsOf } from './model';

/**
 * Edits that concern the source and every translation at once. They are built from the source
 * document, not from the localized page on screen, and are committed without routing.
 */

type Entries = Record<string, TranslationEntry | null>;

const translationOps = (
  doc: SiteDocument,
  entriesOf: (lang: SiteLang, current: Record<string, TranslationEntry>) => Entries,
): EditOp[] =>
  siteLangs(doc)
    .filter((lang) => lang !== defaultLang(doc))
    .flatMap((lang) => {
      const entries = entriesOf(lang, doc.translations?.[lang] ?? {});
      return Object.keys(entries).length
        ? [{ op: 'set_translations' as const, lang, entries }]
        : [];
    });

/** Puts a page into the menu, in every language under the title it has there. */
export function menuEntryOps(doc: SiteDocument, pageId: string): EditOp[] | null {
  const page = doc.pages.find((p) => p.id === pageId);
  if (!page) return null;
  const id = newId('nav');
  return [
    {
      op: 'set_navigation',
      items: [...doc.navigation.items, { id, label: page.title, pageId }],
    },
    ...translationOps(doc, (_lang, cur): Entries => {
      const title = cur[`page:${pageId}.title`];
      return title ? { [`nav:${id}.label`]: title } : {};
    }),
  ];
}

/** The two buttons of a section, in order. */
export function ctaKeys(section: Section): [string, string] | null {
  if (section.type === 'hero') return ['primaryCta', 'secondaryCta'];
  if (section.type === 'cta') return ['primary', 'secondary'];
  return null;
}

/** Swaps the two buttons of a section together with their translations. */
export function swapCtaOps(doc: SiteDocument, pageId: string, sectionId: string): EditOp[] | null {
  const section = doc.pages.find((p) => p.id === pageId)?.sections.find((s) => s.id === sectionId);
  const keys = section && ctaKeys(section);
  if (!section || !keys) return null;
  const props = section.props as unknown as Record<string, Cta | undefined>;
  const [a, b] = keys;
  if (!props[a] || !props[b]) return null;
  const key = (k: string) => `section:${sectionId}.props.${k}.label`;
  return [
    {
      op: 'update_section',
      pageId,
      sectionId,
      changes: { props: { [a]: props[b], [b]: props[a] } },
    },
    ...translationOps(doc, (_lang, cur) => {
      const [ta, tb] = [cur[key(a)], cur[key(b)]];
      return ta || tb ? { [key(a)]: tb ?? null, [key(b)]: ta ?? null } : {};
    }),
  ];
}

/** Copies a value and gives every element inside it an ID of its own. */
function withNewIds<T>(value: T, ids: Map<string, string>): T {
  const next = (old: string) => {
    let id = ids.get(old);
    if (!id) {
      const kind = old.slice(0, old.indexOf('_'));
      // Same prefix as the original, so the kind of an element can still be told from its ID
      id = `${kind}_${newId('item').split('_')[1]}`;
      ids.set(old, id);
    }
    return id;
  };
  const collect = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') {
      const id = (v as { id?: unknown }).id;
      if (typeof id === 'string') next(id);
      Object.values(v).forEach(collect);
    }
  };
  collect(value);
  const rename = (v: unknown): unknown => {
    if (typeof v === 'string') return ids.get(v) ?? v;
    if (Array.isArray(v)) return v.map(rename);
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rename(x)]));
    return v;
  };
  return rename(clone(value)) as T;
}

/** The translations of copied elements, moved to the IDs of the copies. */
const copiedTranslations = (doc: SiteDocument, ids: Map<string, string>) =>
  translationOps(doc, (_lang, cur) => {
    const out: Entries = {};
    for (const [key, entry] of Object.entries(cur)) {
      const owner = /^(?:section|page|scene):([^.]+)\./.exec(key)?.[1];
      if (!owner || !ids.has(owner)) continue;
      const moved = key.replace(/[a-z]{2,4}_[a-z0-9]{6,24}/g, (id) => ids.get(id) ?? id);
      out[moved] = entry;
    }
    return out;
  });

/** Puts a copy of a section right after it. */
export function duplicateSectionOps(
  doc: SiteDocument,
  pageId: string,
  sectionId: string,
): { ops: EditOp[]; id: string } | null {
  const page = doc.pages.find((p) => p.id === pageId);
  const index = page?.sections.findIndex((s) => s.id === sectionId) ?? -1;
  if (!page || index < 0) return null;
  const ids = new Map<string, string>();
  const section = withNewIds(page.sections[index]!, ids);
  return {
    id: section.id,
    ops: [
      { op: 'add_section', pageId, section, index: index + 1 },
      ...copiedTranslations(doc, ids),
    ],
  };
}

/** Puts a copy of a page after it. The copy is not in the menu yet and gets a free address. */
export function duplicatePageOps(
  doc: SiteDocument,
  pageId: string,
  title: (name: string) => string,
): { ops: EditOp[]; id: string } | null {
  const index = doc.pages.findIndex((p) => p.id === pageId);
  if (index < 0) return null;
  const ids = new Map<string, string>();
  const page: Page = withNewIds(doc.pages[index]!, ids);
  page.title = title(page.title).slice(0, 200);
  page.slug = freeSlug(doc, `${page.slug || 'home'}-copy`);
  if (page.kind === 'home') page.kind = 'custom';
  // The title of the copy differs from the original, so its translation would be wrong
  const translations = copiedTranslations(doc, ids).flatMap((o): EditOp[] => {
    if (o.op !== 'set_translations') return [o];
    const entries = { ...o.entries };
    delete entries[`page:${page.id}.title`];
    return Object.keys(entries).length ? [{ ...o, entries }] : [];
  });
  return {
    id: page.id,
    ops: [{ op: 'add_page', page, index: index + 1 }, ...translations],
  };
}

/** An address that no page uses yet. */
export function freeSlug(doc: SiteDocument, wanted: string): string {
  const taken = new Set(doc.pages.map((p) => p.slug));
  const base = wanted.slice(0, 70);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

/* ---- parts of a section ---- */

type Entry = { id: string } & Record<string, unknown>;

/** The list an element belongs to, and its place in there. */
export function entryOf(section: Section, path: string) {
  const [, list, id] = ITEM_PATH.exec(path) ?? [];
  if (!list || !id) return null;
  const entries = (section.props as unknown as Record<string, Entry[] | undefined>)[list] ?? [];
  const index = entries.findIndex((e) => e.id === id);
  return index < 0 ? null : { list, id, entries, index };
}

const writeList = (pageId: string, sectionId: string, list: string, entries: Entry[]): EditOp => ({
  op: 'update_section',
  pageId,
  sectionId,
  changes: { props: { [list]: entries } },
});

/** Moves the entry an element belongs to, one place up or down. */
export function moveEntryOps(
  section: Section,
  pageId: string,
  path: string,
  dir: -1 | 1,
): EditOp[] | null {
  const e = entryOf(section, path);
  const to = e ? e.index + dir : -1;
  if (!e || to < 0 || to >= e.entries.length) return null;
  const next = [...e.entries];
  next.splice(to, 0, ...next.splice(e.index, 1));
  return [writeList(pageId, section.id, e.list, next)];
}

/** Puts a copy of the entry an element belongs to right after it, with its translations. */
export function duplicateEntryOps(
  doc: SiteDocument,
  section: Section,
  pageId: string,
  path: string,
): { ops: EditOp[]; path: string } | null {
  const e = entryOf(section, path);
  if (!e) return null;
  const ids = new Map<string, string>();
  const copy = withNewIds(e.entries[e.index]!, ids);
  // A text placed on a picture would hide the original
  if (e.list === 'overlays')
    for (const key of ['box', 'mobileBox']) {
      const box = copy[key] as { x: number; y: number } | undefined;
      if (box) copy[key] = { ...box, y: Math.min(95, box.y + 8) };
    }
  const from = `section:${section.id}.props.${e.list}[${e.id}].`;
  const to = from.replace(e.id, copy.id);
  return {
    path: path.replace(e.id, copy.id),
    ops: [
      writeList(pageId, section.id, e.list, [
        ...e.entries.slice(0, e.index + 1),
        copy,
        ...e.entries.slice(e.index + 1),
      ]),
      ...translationOps(doc, (_lang, cur) =>
        Object.fromEntries(
          Object.entries(cur)
            .filter(([key]) => key.startsWith(from))
            .map(([key, entry]) => [key.replace(from, to), entry]),
        ),
      ),
    ],
  };
}

/** Whether an element is only a text that its section can do without. */
export const isOptionalText = (section: Section, path: string): boolean =>
  textFieldsOf(section).some((f) => f.path === path && !f.required);

/**
 * Takes away one element. The main text or the picture of a list entry takes the entry with it. Null
 * when the section cannot do without the element.
 */
export function removeElementOps(section: Section, pageId: string, path: string): EditOp[] | null {
  const update = (changes: Record<string, unknown>, unset?: string[]): EditOp[] => [
    { op: 'update_section', pageId, sectionId: section.id, changes, ...(unset ? { unset } : {}) },
  ];
  if (BUTTON_PATH.test(path))
    // Only the main button of a call to action has to stay
    return path === 'props.primary' ? null : update({}, [path]);
  const field = textFieldsOf(section).find((f) => f.path === path);
  const e = entryOf(section, path);
  const whole = field ? field.required : /\.asset$/.test(path);
  if (e && whole) {
    // A form without a field would have nothing to send
    if (section.type === 'contact_form' && e.entries.length < 2) return null;
    return [
      writeList(
        pageId,
        section.id,
        e.list,
        e.entries.filter((x) => x.id !== e.id),
      ),
    ];
  }
  if (!e && field?.required) return null;
  if (!field && !IMAGE_PATH.test(path)) return null;
  const { changes, unset } = fieldChanges(section, path, undefined);
  return update(changes, unset);
}
