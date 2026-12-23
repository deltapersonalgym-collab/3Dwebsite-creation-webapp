import {
  applyOps,
  checkTranslationWrite,
  clone,
  defaultLang,
  deepEqual,
  localizeDocument,
  readAt,
  readKey,
  SCENE_OVERRIDE_PATHS,
  siteLangs,
  sourceHash,
  textPlaces,
  writeText,
  type EditOp,
  type Scene,
  type SiteDocument,
  type SiteLang,
  type TranslationEntry,
} from '@mirai/site-schema';

export type RouteResult =
  /** `both`: text goes to the translation, structure to every language, in one revision. */
  | { kind: 'base' | 'translation' | 'both'; ops: EditOp[] }
  /** `shared`: the setting is the same in every language, so it cannot be changed for one. */
  | { kind: 'invalid'; message: string; shared?: boolean };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function leaves(obj: Obj, prefix = ''): { path: string; value: unknown }[] {
  const out: { path: string; value: unknown }[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (isObj(v) && Object.keys(v).length) out.push(...leaves(v, p));
    else out.push({ path: p, value: v });
  }
  return out;
}

const nested = (list: { path: string; value: unknown }[]): Obj => {
  const out: Obj = {};
  for (const { path, value } of list) {
    const keys = path.split('.');
    let cur = out;
    for (const k of keys.slice(0, -1)) cur = (cur[k] ??= {}) as Obj;
    cur[keys[keys.length - 1]!] = value;
  }
  return out;
};

/** The same changes with the values that `target` holds now. */
const reread = (changes: Obj, target: unknown): Obj =>
  nested(leaves(changes).map((l) => ({ ...l, value: readAt(target, l.path) ?? l.value })));

const OWN = new Set<string>(SCENE_OVERRIDE_PATHS);

/** The part of a change to the 3D that a language can have for itself. The rest is the same in all. */
export const ownPart = (changes: Obj): Obj =>
  nested(leaves(changes).filter((l) => OWN.has(l.path)));

/** Which settings of the 3D a language has for itself, as the keys of its translation. */
export const ownSettings = (doc: SiteDocument, lang: SiteLang, pageId: string): string[] =>
  SCENE_OVERRIDE_PATHS.map((p) => `scene:${pageId}.${p}`).filter(
    (key) => doc.translations?.[lang]?.[key],
  );

/**
 * Makes an edit safe to apply to the source document. Edits are written against the localized page
 * on screen, so a value that replaces a whole list also carries the translated text of that list, and
 * a text that is taken away may be one that the source keeps.
 */
function onSource(op: EditOp, source: SiteDocument, scene: (s: Scene) => Scene): EditOp {
  const page = 'pageId' in op ? source.pages.find((p) => p.id === op.pageId) : undefined;
  const from = <T extends { changes: Obj; unset?: string[] }>(o: T, target: unknown): T => {
    const { unset, ...rest } = o;
    const gone = unset?.filter((path) => readAt(target, path) === undefined);
    return {
      ...rest,
      changes: reread(o.changes, target),
      ...(gone?.length ? { unset: gone } : {}),
    } as T;
  };
  switch (op.op) {
    case 'update_meta':
      return from(op, source.meta);
    case 'set_navigation':
      return { ...op, items: source.navigation.items };
    case 'update_page':
      return page ? from(op, page) : op;
    case 'update_section': {
      const section = page?.sections.find((s) => s.id === op.sectionId);
      return section ? from(op, section) : op;
    }
    case 'update_scene':
      return page?.scene ? from(op, page.scene) : op;
    case 'set_scene':
      return op.scene && page?.scene?.id === op.scene.id ? { ...op, scene: scene(page.scene) } : op;
    default:
      return op;
  }
}

const words = (v: unknown) => (typeof v === 'string' && v.trim() ? v : '');
const listed = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0;

/**
 * Takes an edit of a translated page apart: what was written in this language, and what the source
 * looks like afterwards. Both sides hold the same elements, so a text belongs to the language unless
 * its element is new. An empty text is one that this language leaves out.
 */
function takeApart(doc: SiteDocument, before: SiteDocument, after: SiteDocument) {
  const own = new Map(textPlaces(doc).map((p) => [p.key, p.value]));
  const shown = new Map(textPlaces(before).map((p) => [p.key, p.value]));
  const entries: Record<string, TranslationEntry | null> = {};
  /** Texts of this language alone. The source has to have an empty place for them. */
  const alone = new Set<string>();
  const note = (key: string, v: string | string[]) => {
    entries[key] = { v, s: 'approved', h: sourceHash(own.get(key) ?? '') };
  };
  for (const { key, kind, value } of textPlaces(after)) {
    if (!shown.has(key)) continue;
    const was = shown.get(key);
    if (kind === 'list') {
      if (listed(was) && listed(value) && !deepEqual(was, value)) note(key, value);
      continue;
    }
    if (words(value) === words(was)) continue;
    // Without a text in the source there is nothing to leave out
    if (!words(value) && !words(own.get(key))) entries[key] = null;
    else note(key, words(value));
    if (words(value) && own.get(key) === undefined) alone.add(key);
  }
  /** The document with the texts of the source. Texts of new elements stay, every language has them. */
  const asSource = (d: SiteDocument, open?: Set<string>) => {
    const out = clone(d);
    delete out.translations;
    for (const { key, kind, value } of textPlaces(out)) {
      if (!own.has(key)) continue;
      const text = own.get(key) as string | string[] | undefined;
      // The choices of a field come and go with its type
      if (kind === 'list' && !(listed(text) && value !== undefined)) continue;
      writeText(out, key, text ?? (open?.has(key) ? '' : undefined));
    }
    for (const page of out.pages) if (page.seo && !Object.keys(page.seo).length) delete page.seo;
    return out;
  };
  return {
    entries,
    alone,
    source: asSource(after, alone),
    /** Something other than words changed. */
    structure: !deepEqual(asSource(before), asSource(after)),
  };
}

/**
 * Decides where an edit made on a translated page goes.
 * - Text goes to the translation (written by a person, so it counts as approved). A text can be left
 *   out in this language, or stand in this language alone.
 * - Structure (order, additions, removals, devices, destinations) goes to every language. The
 *   source text stays as it is.
 * - 3D settings changed "for this language only" become overrides of that language. What the 3D is made
 *   of is structure whatever the scope says.
 */
export function routeEdit(
  doc: SiteDocument,
  lang: SiteLang,
  ops: EditOp[],
  sceneScope: 'all' | 'lang' = 'all',
): RouteResult {
  if (lang === defaultLang(doc)) return { kind: 'base', ops };
  const own = sceneScope === 'lang' ? overrideScene(doc, lang, ops) : null;
  if (own) return own;
  const before = localizeDocument(doc, lang);
  let after: SiteDocument;
  try {
    after = applyOps(before, ops).document;
  } catch (e) {
    return { kind: 'invalid', message: e instanceof Error ? e.message : String(e) };
  }
  const { entries, alone, source, structure } = takeApart(doc, before, after);
  const text: EditOp[] = Object.keys(entries).length
    ? [{ op: 'set_translations', lang, entries }]
    : [];
  if (!structure && !alone.size) return { kind: 'translation', ops: text };

  // A replaced scene keeps the settings of the source where this language only shows its own
  const sourceScene = (s: Scene): Scene => {
    const page = doc.pages.find((p) => p.scene?.id === s.id);
    const shown = before.pages.find((p) => p.scene?.id === s.id)?.scene;
    const out = structuredClone(s);
    for (const path of SCENE_OVERRIDE_PATHS) {
      const own = readAt(page?.scene, path);
      if (own === undefined || !deepEqual(readAt(out, path), readAt(shown, path))) continue;
      const [group, key] = path.split('.') as [string, string];
      (out as unknown as Record<string, Obj>)[group]![key] = own;
    }
    return out;
  };
  const base = ops.map((op) => onSource(op, source, sourceScene));
  if (!structure)
    // The source gets nothing but the empty places. What another language still holds there from a
    // text the source once had must not come back with them
    return { kind: 'translation', ops: [...base, ...forget(doc, [...alone], lang), ...text] };
  // Settings changed for every language replace the ones that single languages had of their own
  const settings = ops.flatMap((o) =>
    o.op === 'update_scene' ? leaves(o.changes).map((l) => `scene:${o.pageId}.${l.path}`) : [],
  );
  return {
    kind: text.length ? 'both' : 'base',
    ops: [...base, ...forget(doc, [...alone], lang), ...text, ...forget(doc, settings)],
  };
}

/** Takes entries away in every language, or in every one but `except`. */
function forget(doc: SiteDocument, keys: string[], except?: SiteLang): EditOp[] {
  return siteLangs(doc).flatMap((lang) => {
    const held = lang === except ? [] : keys.filter((k) => doc.translations?.[lang]?.[k]);
    return held.length
      ? [
          {
            op: 'set_translations' as const,
            lang,
            entries: Object.fromEntries(held.map((k) => [k, null])),
          },
        ]
      : [];
  });
}

/** What the 3D is made of, and its words. These go where every other edit goes. */
const CONTENT = /^(?:objects|model|steps|hotspots|alt)(?:\.|$)/;

/** Settings of the 3D for one language. Null if the edit is about something else. */
function overrideScene(doc: SiteDocument, lang: SiteLang, ops: EditOp[]): RouteResult | null {
  const entries: Record<string, TranslationEntry | null> = {};
  let shared: string | undefined;
  let content: string | undefined;
  for (const o of ops) {
    if (o.op !== 'update_scene') return null;
    for (const { path, value } of [
      ...leaves(o.changes),
      ...(o.unset ?? []).map((path) => ({ path, value: undefined })),
    ]) {
      const key = `scene:${o.pageId}.${path}`;
      if (CONTENT.test(path)) content = path;
      else if (!OWN.has(path) || checkTranslationWrite(doc, lang, key, value)) shared = path;
      else {
        const all = readKey(doc, key);
        // Back at the value of all languages, it follows them again
        entries[key] = deepEqual(value, all)
          ? null
          : { v: value as string | number | boolean, s: 'approved', h: sourceHash(all) };
      }
    }
  }
  const own = Object.keys(entries).length > 0;
  // Half for one language and half for all is nothing that anyone asked for
  shared ??= own ? content : undefined;
  if (shared) return { kind: 'invalid', message: shared, shared: true };
  return own ? { kind: 'translation', ops: [{ op: 'set_translations', lang, entries }] } : null;
}
