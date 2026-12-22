import {
  applyOps,
  checkTranslationWrite,
  defaultLang,
  deepEqual,
  localizeDocument,
  readAt,
  readKey,
  SCENE_OVERRIDE_PATHS,
  siteLangs,
  sourceHash,
  translationEntriesFromEdit,
  withSourceText,
  type EditOp,
  type Scene,
  type SiteDocument,
  type SiteLang,
  type TranslationEntry,
} from '@mirai/site-schema';

export type RouteResult =
  /** `both`: text goes to the translation, structure to every language, in one revision. */
  { kind: 'base' | 'translation' | 'both'; ops: EditOp[] } | { kind: 'invalid'; message: string };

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

/** The same changes with the values that `target` holds now. */
function reread(changes: Obj, target: unknown): Obj {
  const out: Obj = {};
  for (const { path, value } of leaves(changes)) {
    const keys = path.split('.');
    let cur = out;
    for (const k of keys.slice(0, -1)) cur = (cur[k] ??= {}) as Obj;
    cur[keys[keys.length - 1]!] = readAt(target, path) ?? value;
  }
  return out;
}

/**
 * Makes an edit safe to apply to the source document. Edits are written against the localized page
 * on screen, so a value that replaces a whole list also carries the translated text of that list.
 */
function onSource(op: EditOp, source: SiteDocument, scene: (s: Scene) => Scene): EditOp {
  const page = 'pageId' in op ? source.pages.find((p) => p.id === op.pageId) : undefined;
  switch (op.op) {
    case 'update_meta':
      return { ...op, changes: reread(op.changes, source.meta) };
    case 'set_navigation':
      return { ...op, items: source.navigation.items };
    case 'update_page':
      return page ? { ...op, changes: reread(op.changes, page) } : op;
    case 'update_section': {
      const section = page?.sections.find((s) => s.id === op.sectionId);
      return section ? { ...op, changes: reread(op.changes, section) } : op;
    }
    case 'update_scene':
      return page?.scene ? { ...op, changes: reread(op.changes, page.scene) } : op;
    case 'set_scene':
      return op.scene && page?.scene?.id === op.scene.id ? { ...op, scene: scene(page.scene) } : op;
    default:
      return op;
  }
}

/**
 * Decides where an edit made on a translated page goes.
 * - Text goes to the translation (written by a person, so it counts as approved).
 * - Structure (order, additions, removals, devices, destinations) goes to every language. The
 *   source text stays as it is.
 * - 3D settings changed "for this language only" become overrides of that language.
 */
export function routeEdit(
  doc: SiteDocument,
  lang: SiteLang,
  ops: EditOp[],
  sceneScope: 'all' | 'lang' = 'all',
): RouteResult {
  if (lang === defaultLang(doc)) return { kind: 'base', ops };
  if (sceneScope === 'lang' && ops.every((o) => o.op === 'update_scene'))
    return overrideScene(doc, lang, ops);
  const before = localizeDocument(doc, lang);
  let after: SiteDocument;
  try {
    after = applyOps(before, ops).document;
  } catch (e) {
    return { kind: 'invalid', message: e instanceof Error ? e.message : String(e) };
  }
  const { entries, outside } = translationEntriesFromEdit(doc, lang, before, after, 'approved');
  const text: EditOp[] = Object.keys(entries).length
    ? [{ op: 'set_translations', lang, entries }]
    : [];
  if (text.length && !outside.length) return { kind: 'translation', ops: text };

  const source = withSourceText(doc, after);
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
  return {
    kind: text.length ? 'both' : 'base',
    ops: [...base, ...text, ...clearOverrides(doc, ops)],
  };
}

/** Settings changed for every language replace the ones that single languages had of their own. */
function clearOverrides(doc: SiteDocument, ops: EditOp[]): EditOp[] {
  const paths = ops.flatMap((o) =>
    o.op === 'update_scene' ? leaves(o.changes).map((l) => `scene:${o.pageId}.${l.path}`) : [],
  );
  return siteLangs(doc).flatMap((lang) => {
    const keys = paths.filter((k) => doc.translations?.[lang]?.[k]);
    return keys.length
      ? [
          {
            op: 'set_translations' as const,
            lang,
            entries: Object.fromEntries(keys.map((k) => [k, null])),
          },
        ]
      : [];
  });
}

function overrideScene(doc: SiteDocument, lang: SiteLang, ops: EditOp[]): RouteResult {
  const entries: Record<string, TranslationEntry> = {};
  for (const o of ops) {
    if (o.op !== 'update_scene') continue;
    if (o.unset?.length) return { kind: 'invalid', message: o.unset[0]! };
    for (const l of leaves(o.changes)) {
      const key = `scene:${o.pageId}.${l.path}`;
      // Only light, camera, motion and the background color can differ between languages
      if (
        !['string', 'number', 'boolean'].includes(typeof l.value) ||
        checkTranslationWrite(doc, lang, key, l.value)
      )
        return { kind: 'invalid', message: l.path };
      entries[key] = {
        v: l.value as string | number | boolean,
        s: 'approved',
        h: sourceHash(readKey(doc, key)),
      };
    }
  }
  return { kind: 'translation', ops: [{ op: 'set_translations', lang, entries }] };
}
