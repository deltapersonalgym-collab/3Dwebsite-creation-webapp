import type { Page, Section, SiteDocument, TranslationEntry } from './document';
import { LANG_OF_TAG, type SiteLang } from './languages';
import { clone, deepEqual } from './paths';

/**
 * 多言語（v3）。原文（既定の言語）は従来どおり各要素に持ち、追加の言語の訳は translations[lang][key] に持つ。
 * キーは安定した要素ID＋項目のパス（例 section:sec_1.props.items[it_2].title）で、ページ・部品の ID を言語間で共有する。
 * 3D の素材・カメラ・照明・動きは既定で全言語に共有し、「この言語のみ」の設定は scene:<pageId>.<設定のパス> の上書きで持つ。
 */

export const defaultLang = (doc: Pick<SiteDocument, 'meta'>): SiteLang =>
  LANG_OF_TAG[doc.meta.locale];

/** サイトで使う言語（既定の言語＋追加の言語）。published：公開する言語だけ */
export function siteLangs(doc: Pick<SiteDocument, 'meta'>, published = false): SiteLang[] {
  const extra = (doc.meta.languages ?? [])
    .filter((l) => !published || l.publish)
    .map((l) => l.lang);
  return [defaultLang(doc), ...extra];
}

export type TranslatableKind = 'text' | 'multiline' | 'list';
export interface TranslatableField {
  key: string;
  value: string | string[];
  kind: TranslatableKind;
  /** 画面の並び（ページ → 部品）に使う */
  pageId?: string;
}

/** 部品の中の訳す項目（パスは制作スタジオの書き方と同じ） */
function sectionFields(s: Section): { path: string; kind: TranslatableKind }[] {
  const out: { path: string; kind: TranslatableKind }[] = [];
  const p = s.props as Record<string, unknown>;
  const T = (path: string, kind: TranslatableKind = 'text') => out.push({ path, kind });
  const list = <X extends { id: string }>(key: string, fields: [string, TranslatableKind][]) => {
    for (const it of (p[key] as X[] | undefined) ?? [])
      for (const [f, kind] of fields) T(`props.${key}[${it.id}].${f}`, kind);
  };
  switch (s.type) {
    case 'hero':
      T('props.eyebrow');
      T('props.heading');
      T('props.subheading', 'multiline');
      T('props.primaryCta.label');
      T('props.secondaryCta.label');
      list('overlays', [['text', 'text']]);
      break;
    case 'text':
      T('props.heading');
      T('props.body', 'multiline');
      break;
    case 'features':
      T('props.heading');
      list('items', [
        ['title', 'text'],
        ['body', 'multiline'],
      ]);
      break;
    case 'specs':
      T('props.heading');
      list('rows', [
        ['label', 'text'],
        ['value', 'text'],
      ]);
      T('props.note', 'multiline');
      break;
    case 'gallery':
      T('props.heading');
      list('images', [
        ['alt', 'text'],
        ['caption', 'text'],
      ]);
      break;
    case 'cases':
      T('props.heading');
      list('items', [
        ['title', 'text'],
        ['summary', 'multiline'],
      ]);
      break;
    case 'cta':
      T('props.heading');
      T('props.body', 'multiline');
      T('props.primary.label');
      T('props.secondary.label');
      break;
    case 'contact_form':
      T('props.heading');
      T('props.body', 'multiline');
      list('fields', [
        ['label', 'text'],
        ['options', 'list'],
      ]);
      T('props.submitLabel');
      T('props.successMessage', 'multiline');
      break;
    case 'faq':
      T('props.heading');
      list('items', [
        ['question', 'text'],
        ['answer', 'multiline'],
      ]);
      break;
    case 'extension_block':
      T('props.fallback.heading');
      T('props.fallback.text', 'multiline');
      T('props.fallback.link.label');
      break;
  }
  return out;
}

/**
 * 「この言語のみ」で言語ごとに変えてよい 3D の設定（文字以外）。
 * 構造・素材・リンク先・端末別の配置（preset・model・display・steps・hotspots の位置や行き先・id）は含めない。
 */
export const SCENE_OVERRIDE_PATHS = [
  'motion.autoRotate',
  'motion.rotateSpeed',
  'motion.scrollLinked',
  'camera.fov',
  'camera.distance',
  'camera.height',
  'lighting.preset',
  'lighting.intensity',
  'background.color',
] as const;

/** 訳のキーの種類：文字（text・multiline・list）か、言語ごとの 3D の設定（scene） */
export type TranslationKeyKind = TranslatableKind | 'scene';

/** プロトタイプを書き換えうる名前（キーのどこにあっても受け付けない） */
const UNSAFE_SEGMENT = /(^|[.:[\]])(__proto__|constructor|prototype)(?=$|[.[\]])/;
/** 訳のキーの書式：meta.name、または <要素>:<要素ID>.<項目>（項目は英字の名前と [要素ID] の並び） */
const STRICT_KEY =
  /^(?:meta\.name|(?:page|section|scene|nav):[a-z]{2,4}_[a-z0-9]{6,24}\.[A-Za-z][A-Za-z0-9]*(?:\[[a-z]{2,4}_[a-z0-9]{6,24}\])?(?:\.[A-Za-z][A-Za-z0-9]*(?:\[[a-z]{2,4}_[a-z0-9]{6,24}\])?)*)$/;

/** A place of the document that can hold text. `value` is undefined where the element does without the text. */
export interface TextPlace {
  key: string;
  value: unknown;
  kind: TranslatableKind;
  /** 画面の並び（ページ → 部品）に使う */
  pageId?: string;
}

/**
 * Every place that can hold text, in the order of the pages, with the ones that are empty or left out. Only
 * elements that exist have places: a button that is not there has none for its label.
 */
export function textPlaces(doc: SiteDocument): TextPlace[] {
  const out: TextPlace[] = [];
  const add = (key: string, value: unknown, kind: TranslatableKind, pageId?: string) =>
    out.push({ key, value, kind, pageId });
  add('meta.name', doc.meta.name, 'text');
  for (const n of doc.navigation.items) add(`nav:${n.id}.label`, n.label, 'text');
  for (const page of doc.pages) {
    add(`page:${page.id}.title`, page.title, 'text', page.id);
    add(`page:${page.id}.description`, page.description, 'multiline', page.id);
    add(`page:${page.id}.seo.title`, page.seo?.title, 'text', page.id);
    add(`page:${page.id}.seo.description`, page.seo?.description, 'multiline', page.id);
    if (page.scene) {
      add(`scene:${page.id}.alt`, page.scene.alt, 'text', page.id);
      for (const st of page.scene.steps ?? [])
        add(`scene:${page.id}.steps[${st.id}].caption`, st.caption, 'text', page.id);
      for (const h of page.scene.hotspots ?? [])
        add(`scene:${page.id}.hotspots[${h.id}].label`, h.label, 'text', page.id);
    }
    for (const s of page.sections)
      for (const f of sectionFields(s)) {
        const holder = readAt(s, f.path.slice(0, f.path.lastIndexOf('.')));
        if (holder && typeof holder === 'object')
          add(`section:${s.id}.${f.path}`, readAt(s, f.path), f.kind, page.id);
      }
  }
  return out;
}

/**
 * 文書の中で訳（または言語ごとの 3D の設定）を持てるキーと、その種類の一覧。
 * 原文の値が空の項目も含める（訳の書き込みの検査に使う）。ここにないキーの訳は保存せず、公開・プレビューにも使わない。
 */
export function translationKeyIndex(doc: SiteDocument): Map<string, TranslationKeyKind> {
  const out = new Map<string, TranslationKeyKind>();
  for (const p of textPlaces(doc)) if (p.value !== undefined) out.set(p.key, p.kind);
  for (const page of doc.pages)
    if (page.scene) for (const p of SCENE_OVERRIDE_PATHS) out.set(`scene:${page.id}.${p}`, 'scene');
  return out;
}

/** 訳の値がキーの種類に合うか（文字は文字列、選択肢は文字列の配列、3D の設定は原文と同じ型） */
function valueFits(kind: TranslationKeyKind, value: unknown, source: unknown): boolean {
  if (kind === 'text' || kind === 'multiline') return typeof value === 'string';
  if (kind === 'list') return Array.isArray(value) && value.every((x) => typeof x === 'string');
  return (
    (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') &&
    typeof value === typeof source
  );
}

export type TranslationKeyProblem =
  | 'unsafe'
  | 'format'
  | 'default_lang'
  | 'unknown_lang'
  | 'not_found'
  | 'not_translatable'
  | 'type';

/**
 * 訳の書き込み（set_translations の1項目）を検査する。手の編集・API・AI の出力・提案の適用のどれから来ても同じ判定。
 * entry が null（訳の削除）はキーの書式だけを確かめる（原文の要素がなくなった古い訳を消せるように）。
 */
export function checkTranslationWrite(
  doc: SiteDocument,
  lang: SiteLang,
  key: string,
  value: unknown | null,
  index: Map<string, TranslationKeyKind> = translationKeyIndex(doc),
): TranslationKeyProblem | null {
  if (key.length > 200 || UNSAFE_SEGMENT.test(key)) return 'unsafe';
  if (!STRICT_KEY.test(key)) return 'format';
  if (value === null) return null;
  if (lang === defaultLang(doc)) return 'default_lang';
  if (!(doc.meta.languages ?? []).some((l) => l.lang === lang)) return 'unknown_lang';
  const kind = index.get(key);
  if (!kind) return readKey(doc, key) !== undefined ? 'not_translatable' : 'not_found';
  return valueFits(kind, value, readKey(doc, key)) ? null : 'type';
}

function tokens(path: string): string[] {
  return [...path.matchAll(/([A-Za-z0-9_]+)|\[([^\]]+)\]/g)].map((m) => m[1] ?? `[${m[2]}]`);
}

export function readAt(root: unknown, path: string): unknown {
  let cur: unknown = root;
  for (const tk of tokens(path)) {
    if (cur === null || typeof cur !== 'object') return undefined;
    if (tk.startsWith('[')) {
      const id = tk.slice(1, -1);
      cur = Array.isArray(cur) ? cur.find((x) => (x as { id?: string })?.id === id) : undefined;
    } else cur = (cur as Record<string, unknown>)[tk];
  }
  return cur;
}

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * 既存の項目だけを書き換える（原文にない項目は作らない：訳だけが残った古いキーは無視する）。
 * 自分自身の項目だけをたどり、プロトタイプの名前（__proto__ など）は書き換えない。
 */
function writeAt(root: unknown, path: string, value: unknown): boolean {
  if (UNSAFE_SEGMENT.test(path)) return false;
  const tk = tokens(path);
  let cur: unknown = root;
  for (let i = 0; i < tk.length - 1; i++) {
    const k = tk[i]!;
    if (cur === null || typeof cur !== 'object') return false;
    if (k.startsWith('[')) {
      cur = Array.isArray(cur)
        ? cur.find((x) => (x as { id?: string })?.id === k.slice(1, -1))
        : undefined;
    } else {
      if (Array.isArray(cur) || !hasOwn(cur, k)) return false;
      cur = (cur as Record<string, unknown>)[k];
    }
  }
  const last = tk[tk.length - 1]!;
  if (cur === null || typeof cur !== 'object' || Array.isArray(cur) || last.startsWith('['))
    return false;
  const obj = cur as Record<string, unknown>;
  if (!hasOwn(obj, last)) return false;
  obj[last] = clone(value);
  return true;
}

/** 文書の中の、訳す項目の一覧（原文の値つき）。空の項目は含めない */
export function translatableFields(doc: SiteDocument): TranslatableField[] {
  return textPlaces(doc).filter((p): p is TranslatableField =>
    typeof p.value === 'string'
      ? p.value.trim() !== ''
      : Array.isArray(p.value) && !!p.value.length,
  );
}

/** キーの指す要素と、その中のパス */
function locate(doc: SiteDocument, key: string): { target: unknown; path: string } | null {
  if (key === 'meta.name') return { target: doc.meta, path: 'name' };
  const m = /^(page|section|scene|nav):([^.]+)\.(.+)$/.exec(key);
  if (!m) return null;
  const [, kind, id, path] = m as unknown as [string, string, string, string];
  if (kind === 'nav') return { target: doc.navigation.items.find((n) => n.id === id), path };
  if (kind === 'page') return { target: doc.pages.find((p) => p.id === id), path };
  if (kind === 'scene') return { target: doc.pages.find((p) => p.id === id)?.scene, path };
  for (const p of doc.pages) {
    const s = p.sections.find((x) => x.id === id);
    if (s) return { target: s, path };
  }
  return null;
}

export function readKey(doc: SiteDocument, key: string): unknown {
  const loc = locate(doc, key);
  return loc?.target ? readAt(loc.target, loc.path) : undefined;
}

/** Writes the text at a place of the document (textPlaces), or leaves the text out if there is no value. */
export function writeText(
  doc: SiteDocument,
  key: string,
  value: string | string[] | undefined,
): void {
  const loc = locate(doc, key);
  const cut = loc?.path.lastIndexOf('.') ?? -1;
  const field = loc?.path.slice(cut + 1);
  if (!loc?.target || !field || UNSAFE_SEGMENT.test(loc.path)) return;
  let holder = cut < 0 ? loc.target : readAt(loc.target, loc.path.slice(0, cut));
  // Settings for search engines are the one group that a page can be without
  if (holder === undefined && value !== undefined && loc.path === `seo.${field}`)
    holder = (loc.target as Page).seo = {};
  if (!holder || typeof holder !== 'object' || Array.isArray(holder)) return;
  if (value === undefined) delete (holder as Record<string, unknown>)[field];
  else (holder as Record<string, unknown>)[field] = clone(value);
}

/** 原文の目印（短いハッシュ）。原文が変わると変わり、訳が「更新の候補」になる */
export function sourceHash(value: unknown): string {
  const s = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * 言語ごとに訳を当てた文書（既定の言語なら元の文書）。訳のない項目は原文のまま。
 * 訳を持てるキー（translationKeyIndex）で、値の型が合うものだけを当てる。古いデータや不正な書き込みに残った
 * 構造の項目（リンク先・URL・素材・3D の種類など）を指すキーは、プレビュー・公開のどちらにも使わない。
 */
export function localizeDocument(doc: SiteDocument, lang: SiteLang): SiteDocument {
  if (lang === defaultLang(doc)) return doc;
  const entries = doc.translations?.[lang];
  if (!entries) return doc;
  const index = translationKeyIndex(doc);
  const out = clone(doc);
  for (const [key, e] of Object.entries(entries)) {
    const kind = index.get(key);
    if (!kind || UNSAFE_SEGMENT.test(key)) continue;
    if (!valueFits(kind, e.v, readKey(doc, key))) continue;
    const loc = locate(out, key);
    if (loc?.target) writeAt(loc.target, loc.path, e.v);
  }
  return out;
}

export interface TranslationState {
  key: string;
  source: string | string[];
  kind: TranslatableKind;
  pageId?: string;
  entry?: TranslationEntry;
  /** missing：訳がない、draft：AI の訳・未確認、stale：確認後に原文が変わった、approved：確認済み */
  state: 'missing' | 'draft' | 'stale' | 'approved';
}

/** 言語の訳の状態（項目ごと） */
export function translationStates(doc: SiteDocument, lang: SiteLang): TranslationState[] {
  const entries = doc.translations?.[lang] ?? {};
  return translatableFields(doc).map((f) => {
    const entry = entries[f.key];
    const state: TranslationState['state'] = !entry
      ? 'missing'
      : entry.h !== sourceHash(f.value)
        ? 'stale'
        : entry.s === 'draft'
          ? 'draft'
          : 'approved';
    return { key: f.key, source: f.value, kind: f.kind, pageId: f.pageId, entry, state };
  });
}

/**
 * 訳の書き込み（set_translations）のうち、いまの原文に対して作られていないもの（原文の目印 h が一致しない）のキー。
 * AI の訳の提案を適用する前に使う：依頼の後に原文が変わっていれば、古い原文の訳を「新しい訳」として入れない。
 */
export function staleTranslationWrites(doc: SiteDocument, ops: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const raw of ops) {
    const o = raw as { op?: unknown; lang?: unknown; entries?: unknown };
    if (o?.op !== 'set_translations' || !o.entries || typeof o.entries !== 'object') continue;
    for (const [key, entry] of Object.entries(
      o.entries as Record<string, TranslationEntry | null>,
    )) {
      if (entry && entry.h !== sourceHash(readKey(doc, key))) out.push(`${String(o.lang)}#${key}`);
    }
  }
  return out;
}

export function translationSummary(doc: SiteDocument, lang: SiteLang) {
  const states = translationStates(doc, lang);
  const count = (s: TranslationState['state']) => states.filter((x) => x.state === s).length;
  return {
    total: states.length,
    approved: count('approved'),
    draft: count('draft'),
    stale: count('stale'),
    missing: count('missing'),
  };
}

/**
 * A copy of `doc` in which every text that `source` holds is the source text again. Elements are
 * matched by their ID, so the copy keeps the order and the structure of `doc`.
 */
export function withSourceText(source: SiteDocument, doc: SiteDocument): SiteDocument {
  const out = clone(doc);
  for (const f of translatableFields(source)) {
    const loc = locate(out, f.key);
    if (loc?.target) writeAt(loc.target, loc.path, f.value);
  }
  return out;
}

/**
 * 翻訳版の編集：訳を当てた文書の編集の前後から、訳の項目（set_translations の entries）を作る。
 * 文字以外（並び・3D・リンク先など）の変更は返さず、outside に挙げる（翻訳版では原文の構造を変えない）。
 */
export function translationEntriesFromEdit(
  base: SiteDocument,
  lang: SiteLang,
  localizedBefore: SiteDocument,
  localizedAfter: SiteDocument,
  status: TranslationEntry['s'],
): { entries: Record<string, TranslationEntry>; outside: string[] } {
  const fieldsBefore = new Map(translatableFields(localizedBefore).map((f) => [f.key, f.value]));
  const entries: Record<string, TranslationEntry> = {};
  for (const f of translatableFields(localizedAfter)) {
    // 新しく足した要素の文（前の文書にない項目）は訳ではなく構造の変更として扱う
    if (!fieldsBefore.has(f.key)) continue;
    const before = fieldsBefore.get(f.key);
    if (JSON.stringify(before) === JSON.stringify(f.value)) continue;
    entries[f.key] = { v: f.value, s: status, h: sourceHash(readKey(base, f.key)) };
  }
  // 文字の項目を原文で埋め戻した文書どうしで比べ、残った差（構造の変更）を挙げる
  const strip = (d: SiteDocument) => {
    const c = withSourceText(base, d);
    delete (c as { translations?: unknown }).translations;
    return c;
  };
  // キーの順序に依らずに比べる（手で作った文書・保存の形式の違いで「構造の変更」と誤らない）
  const outside = deepEqual(strip(localizedBefore), strip(localizedAfter)) ? [] : ['structure'];
  return { entries, outside };
}

/** 数・型番などの抜き出し（全角は半角にそろえる） */
function figures(text: string): string[] {
  const norm = text.replace(/[０-９Ａ-Ｚａ-ｚ．，]/g, (c) =>
    String.fromCharCode(c.charCodeAt(0) - 0xfee0),
  );
  return [...norm.matchAll(/[A-Za-z]*\d[\dA-Za-z.,:/-]*/g)].map((m) => m[0].replace(/[.,]$/, ''));
}

export interface TranslationIssue {
  key: string;
  kind: 'figure_missing' | 'figure_added' | 'glossary_keep' | 'glossary_fixed';
  detail: string;
}

/**
 * 訳の検査：原文の数・単位・型番が訳に残っているか、原文にない数を足していないか（翻訳を理由に補わない）、
 * 用語の扱い（原文のまま／決めた訳）に従っているか。
 */
export function checkTranslation(
  doc: SiteDocument,
  lang: SiteLang,
  key: string,
  translated: string | string[],
): TranslationIssue[] {
  const source = readKey(doc, key);
  const src = Array.isArray(source) ? source.join('\n') : String(source ?? '');
  const out = Array.isArray(translated) ? translated.join('\n') : translated;
  const issues: TranslationIssue[] = [];
  const srcFigs = figures(src);
  const outFigs = figures(out);
  for (const f of srcFigs)
    if (!outFigs.includes(f)) issues.push({ key, kind: 'figure_missing', detail: f });
  for (const f of outFigs)
    if (!srcFigs.includes(f)) issues.push({ key, kind: 'figure_added', detail: f });
  for (const g of doc.glossary ?? []) {
    if (!src.includes(g.term)) continue;
    if (g.mode === 'keep' && !out.includes(g.term))
      issues.push({ key, kind: 'glossary_keep', detail: g.term });
    const fixed = g.translations?.[lang];
    if (g.mode === 'fixed' && fixed && !out.includes(fixed))
      issues.push({ key, kind: 'glossary_fixed', detail: `${g.term} → ${fixed}` });
  }
  return issues;
}

/** 公開する言語のページの URL（先頭の / なし）。既定の言語は接頭辞なし、追加の言語は <lang>/… */
export function langPath(doc: Pick<SiteDocument, 'meta'>, lang: SiteLang, slug: string): string {
  if (lang === defaultLang(doc)) return slug;
  return slug ? `${lang}/${slug}` : lang;
}

export type { Page };
