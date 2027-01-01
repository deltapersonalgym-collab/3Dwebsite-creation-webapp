import type { Page, Scene, SceneObject, Section, SiteDocument } from '@mirai/site-schema';
import type { MessageKey } from '@/i18n/t';

export type Device = 'desktop' | 'mobile';

/**
 * What the canvas, the layers and the inspector work on. The path of an element is a field inside its
 * section (`props.heading`, `props.primaryCta`, `props.items[it_1].title`). An object is a part of the
 * 3D scene. The ID of the scene itself stands for its main model.
 */
export type Selection =
  | { kind: 'page' }
  | { kind: 'section'; sectionId: string }
  | { kind: 'element'; sectionId: string; path: string }
  | { kind: 'scene' }
  | { kind: 'object'; objectId: string }
  | null;

export const sameSelection = (a: Selection, b: Selection) =>
  JSON.stringify(a) === JSON.stringify(b);

/** A button inside a section. Its path leads to the whole button, not only to its words. */
export const BUTTON_PATH = /^props\.(primaryCta|secondaryCta|primary|secondary)$/;
export const OVERLAY_PATH = /^props\.overlays\[([^\]]+)\]\.text$/;
/** An entry of a list, such as one question of an FAQ. */
export const ITEM_PATH = /^props\.([a-zA-Z]+)\[([^\]]+)\]/;
export const IMAGE_PATH = /^props\.(media|images\[[^\]]+\]\.asset|items\[[^\]]+\]\.image)$/;

/** 文字の項目（キャンバスで直接書き換えられるもの） */
export interface TextField {
  path: string;
  label: MessageKey;
  multiline: boolean;
  /** A heading: one line as a rule, and people may break it where they like. */
  breaks?: boolean;
  /** 空にできない（スキーマで必須） */
  required: boolean;
  /** Longest text the document takes. */
  max: number;
}

const F = (
  path: string,
  label: MessageKey,
  multiline = false,
  required = false,
  max = 200,
): TextField => ({ path, label, multiline, required, max });
const H = (required = false, path = 'props.heading'): TextField => ({
  ...F(path, 'studio.field.heading', false, required),
  breaks: true,
});

/** The line breaks of a heading without blank lines and without spaces around them. */
export const tidyBreaks = (text: string) => text.replace(/[^\S\n]*\n\s*/g, '\n').trim();

/** 部品の種類ごとの文字の項目（キャンバスの data-vx-path と同じ書き方） */
export function textFieldsOf(section: Section): TextField[] {
  const p = section.props as Record<string, unknown>;
  const list = (key: string, fields: [string, MessageKey, boolean, boolean, number?][]) =>
    ((p[key] as { id: string }[] | undefined) ?? []).flatMap((it) =>
      fields.map(([f, label, ml, req, max]) =>
        F(`props.${key}[${it.id}].${f}`, label, ml, req, max),
      ),
    );
  switch (section.type) {
    case 'hero':
      return [
        F('props.eyebrow', 'studio.field.eyebrow'),
        H(true),
        F('props.subheading', 'studio.field.subheading', true, false, 500),
        ...(section.props.primaryCta
          ? [F('props.primaryCta.label', 'studio.field.primaryCta', false, true)]
          : []),
        ...(section.props.secondaryCta
          ? [F('props.secondaryCta.label', 'studio.field.secondaryCta', false, true)]
          : []),
        ...list('overlays', [['text', 'studio.field.overlay', false, true]]),
      ];
    case 'text':
      return [H(), F('props.body', 'studio.field.body', true, false, 5000)];
    case 'features':
      return [
        H(),
        ...list('items', [
          ['title', 'studio.field.itemTitle', false, true],
          ['body', 'studio.field.itemBody', true, false, 1000],
        ]),
      ];
    case 'specs':
      return [
        H(),
        ...list('rows', [
          ['label', 'studio.field.rowLabel', false, true],
          ['value', 'studio.field.rowValue', false, false, 500],
        ]),
        F('props.note', 'studio.field.note', true, false, 500),
      ];
    case 'gallery':
      return [H(), ...list('images', [['caption', 'studio.field.caption', false, false]])];
    case 'cases':
      return [
        H(),
        ...list('items', [
          ['title', 'studio.field.itemTitle', false, true],
          ['summary', 'studio.field.itemBody', true, false, 1000],
        ]),
      ];
    case 'cta':
      return [
        H(true),
        F('props.body', 'studio.field.body', true, false, 1000),
        F('props.primary.label', 'studio.field.primaryCta', false, true),
        ...(section.props.secondary
          ? [F('props.secondary.label', 'studio.field.secondaryCta', false, true)]
          : []),
      ];
    case 'contact_form':
      return [
        H(true),
        F('props.body', 'studio.field.body', true, false, 1000),
        ...list('fields', [['label', 'studio.field.fieldLabel', false, true]]),
        F('props.submitLabel', 'studio.field.submitLabel', false, true),
      ];
    case 'faq':
      return [
        H(),
        ...list('items', [
          ['question', 'studio.field.question', false, true],
          ['answer', 'studio.field.answer', true, false, 2000],
        ]),
      ];
    case 'extension_block':
      return [
        H(false, 'props.fallback.heading'),
        F('props.fallback.text', 'studio.field.body', true, false, 1000),
      ];
  }
}

/** パスを部分に分ける：`props.items[it_1].title` → ['props', 'items', '[it_1]', 'title'] */
function tokens(path: string): string[] {
  return [...path.matchAll(/([A-Za-z0-9_]+)|\[([^\]]+)\]/g)].map((m) => m[1] ?? `[${m[2]}]`);
}

export function readPath(root: unknown, path: string): unknown {
  let cur: unknown = root;
  for (const tk of tokens(path)) {
    if (cur === null || typeof cur !== 'object') return undefined;
    if (tk.startsWith('[')) {
      const id = tk.slice(1, -1);
      cur = (cur as { id?: string }[]).find?.((x) => x?.id === id);
    } else cur = (cur as Record<string, unknown>)[tk];
  }
  return cur;
}

/** Texts that may be empty but have to be there. Any other text goes away when it is empty. */
const KEPT_EMPTY: Partial<Record<Section['type'], RegExp>> = {
  text: /^props\.body$/,
  features: /\]\.body$/,
  specs: /\]\.value$/,
  gallery: /\]\.alt$/,
  cases: /\]\.summary$/,
  contact_form: /^props\.successMessage$/,
  faq: /\]\.answer$/,
  extension_block: /^props\.fallback\.text$/,
};

/**
 * Changes for `update_section` that write one text of a section. An entry of a list replaces the
 * whole list, because lists are values to the editing operations.
 */
export function fieldChanges(
  section: Section,
  path: string,
  text: string | undefined,
): { changes: Record<string, unknown>; unset?: string[] } {
  const tk = tokens(path);
  const listIdx = tk.findIndex((x) => x.startsWith('['));
  const value = text || (KEPT_EMPTY[section.type]?.test(path) ? '' : undefined);
  if (listIdx < 0) {
    if (value === undefined) return { changes: {}, unset: [tk.join('.')] };
    const changes: Record<string, unknown> = {};
    let cur = changes;
    tk.forEach((k, i) => {
      if (i === tk.length - 1) cur[k] = value;
      else cur = (cur[k] = {}) as Record<string, unknown>;
    });
    return { changes };
  }
  // 配列の要素：配列の親までのパスに、書き換えた配列を置く
  const listPath = tk.slice(0, listIdx);
  const id = tk[listIdx]!.slice(1, -1);
  const field = tk.slice(listIdx + 1);
  const arr = structuredClone(readPath(section, listPath.join('.')) as Record<string, unknown>[]);
  const item = arr.find((x) => x.id === id);
  if (!item) return { changes: {} };
  let cur = item;
  field.forEach((k, i) => {
    if (i === field.length - 1) {
      if (value === undefined) delete cur[k];
      else cur[k] = value;
    } else cur = (cur[k] ??= {}) as Record<string, unknown>;
  });
  const changes: Record<string, unknown> = {};
  let c = changes;
  listPath.forEach((k, i) => {
    if (i === listPath.length - 1) c[k] = arr;
    else c = (c[k] = {}) as Record<string, unknown>;
  });
  return { changes };
}

/** AI に渡す「変えてよい項目」：要素を選んでいればその項目、部品全体なら props、3Dなら演出の設定 */
export function allowedPathsFor(sel: Selection): string[] | null {
  if (!sel) return null;
  if (sel.kind === 'element') {
    // ボタン（CTA）の文言を選んだときは、ボタン全体（文言とリンク先）を許す
    return [sel.path.replace(/\.label$/, '')];
  }
  if (sel.kind === 'section') return ['props'];
  if (sel.kind === 'scene' || sel.kind === 'object')
    return ['motion', 'lighting', 'camera', 'background', 'mobile', 'steps', 'hotspots', 'alt'];
  return null;
}

/**
 * Requests that the studio offers for the selected part. They are sent as they are written, so each of them has to work
 * everywhere it is offered (server/ai/p1/contract.r15.test.ts)
 */
export function suggestionsFor(sel: Selection, page: Page): MessageKey[] {
  if (!sel || sel.kind === 'object') return [];
  if (sel.kind === 'scene') return ['studio.ai.suggest.halfRotate', 'studio.ai.suggest.warmLight'];
  if (sel.kind === 'element')
    return BUTTON_PATH.test(sel.path)
      ? ['studio.ai.suggest.ctaAction']
      : ['studio.ai.suggest.shorter', 'studio.ai.suggest.concrete'];
  const heading = (s: Section | undefined) => !!s && readPath(s, 'props.heading');
  const named =
    sel.kind === 'section'
      ? heading(page.sections.find((s) => s.id === sel.sectionId))
      : page.sections.some(heading);
  return named ? ['studio.ai.suggest.headingShorter'] : [];
}

export function scopeFor(sel: Selection, pageId: string): string[] | null {
  if (!sel) return null;
  if (sel.kind === 'section' || sel.kind === 'element') return [`section:${sel.sectionId}`];
  if (sel.kind === 'scene' || sel.kind === 'object') return [`scene:${pageId}`];
  if (sel.kind === 'page') return [`page:${pageId}`];
  return null;
}

/**
 * The other areas that a request which ended in a question can be asked for again. A request about a part stays with that part, and
 * the server takes a proposal for a page or a section only, never for the whole site
 */
export function otherAreas<A extends { scope?: string[] | null }>(
  run: { mode: 'apply' | 'propose'; scope: string[] | null; allowedPaths: string[] | null },
  areas: A[],
): A[] {
  if (run.allowedPaths) return [];
  return areas.filter(
    (a) => String(a.scope) !== String(run.scope) && (a.scope || run.mode !== 'propose'),
  );
}

/** A site as it is created without a template. Nothing is lost if another one takes its place. */
export const isBlank = (site: SiteDocument): boolean =>
  site.pages.length === 1 &&
  site.pages.every((p) => p.sections.length <= 1 && !p.scene?.objects?.length && !p.scene?.model);

/** 文書の中のセクションを探す */
export function findSection(doc: SiteDocument, sectionId: string) {
  for (const page of doc.pages) {
    const section = page.sections.find((s) => s.id === sectionId);
    if (section) return { page, section };
  }
  return null;
}

/** Whether the selected thing is still in the page. */
export function stillThere(sel: Selection, page: Page): boolean {
  if (!sel || sel.kind === 'page') return true;
  if (sel.kind === 'scene') return !!page.scene;
  if (sel.kind === 'object') return !!objectOf(page.scene, sel.objectId);
  const section = page.sections.find((s) => s.id === sel.sectionId);
  if (!section) return false;
  if (sel.kind === 'section') return true;
  const item = ITEM_PATH.exec(sel.path);
  if (BUTTON_PATH.test(sel.path) || IMAGE_PATH.test(sel.path))
    return readPath(section, sel.path) !== undefined;
  return !item || readPath(section, `props.${item[1]}[${item[2]}]`) !== undefined;
}

/** One object of a scene, or its main model as an object. */
export function objectOf(scene: Scene | undefined, id: string): SceneObject | 'model' | null {
  if (!scene) return null;
  if (id === scene.id) return 'model';
  return scene.objects?.find((o) => o.id === id) ?? null;
}

/** スマホでの見た目の並び（mobile.order → 元の順） */
export function mobileOrder(sections: Section[]): Section[] {
  return sections
    .map((s, i) => ({ s, i, o: s.layout?.mobile?.order ?? 0 }))
    .sort((a, b) => a.o - b.o || a.i - b.i)
    .map((x) => x.s);
}
