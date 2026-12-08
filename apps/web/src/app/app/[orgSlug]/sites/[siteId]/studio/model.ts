import type { Section, SiteDocument } from '@mirai/site-schema';
import type { MessageKey } from '@/i18n/t';

export type Device = 'desktop' | 'mobile';

/**
 * キャンバスとレイヤーで共有する選択。element の path は部品の中の項目
 * （`props.heading`、`props.primaryCta`、`props.items[it_1].title`）。
 */
export type Selection =
  | { kind: 'page' }
  | { kind: 'section'; sectionId: string }
  | { kind: 'element'; sectionId: string; path: string }
  | { kind: 'scene' }
  | null;

export const sameSelection = (a: Selection, b: Selection) =>
  JSON.stringify(a) === JSON.stringify(b);

/** 文字の項目（キャンバスで直接書き換えられるもの） */
export interface TextField {
  path: string;
  label: MessageKey;
  multiline: boolean;
  /** 空にできない（スキーマで必須） */
  required: boolean;
}

const F = (path: string, label: MessageKey, multiline = false, required = false): TextField => ({
  path,
  label,
  multiline,
  required,
});

/** 部品の種類ごとの文字の項目（キャンバスの data-vx-path と同じ書き方） */
export function textFieldsOf(section: Section): TextField[] {
  const p = section.props as Record<string, unknown>;
  const list = (key: string, fields: [string, MessageKey, boolean, boolean][]) =>
    ((p[key] as { id: string }[] | undefined) ?? []).flatMap((it) =>
      fields.map(([f, label, ml, req]) => F(`props.${key}[${it.id}].${f}`, label, ml, req)),
    );
  switch (section.type) {
    case 'hero':
      return [
        F('props.eyebrow', 'studio.field.eyebrow'),
        F('props.heading', 'studio.field.heading', false, true),
        F('props.subheading', 'studio.field.subheading', true),
        ...(section.props.primaryCta
          ? [F('props.primaryCta.label', 'studio.field.primaryCta', false, true)]
          : []),
        ...(section.props.secondaryCta
          ? [F('props.secondaryCta.label', 'studio.field.secondaryCta', false, true)]
          : []),
        ...list('overlays', [['text', 'studio.field.overlay', false, true]]),
      ];
    case 'text':
      return [
        F('props.heading', 'studio.field.heading'),
        F('props.body', 'studio.field.body', true),
      ];
    case 'features':
      return [
        F('props.heading', 'studio.field.heading'),
        ...list('items', [
          ['title', 'studio.field.itemTitle', false, true],
          ['body', 'studio.field.itemBody', true, false],
        ]),
      ];
    case 'specs':
      return [
        F('props.heading', 'studio.field.heading'),
        ...list('rows', [
          ['label', 'studio.field.rowLabel', false, true],
          ['value', 'studio.field.rowValue', false, false],
        ]),
        F('props.note', 'studio.field.note', true),
      ];
    case 'gallery':
      return [
        F('props.heading', 'studio.field.heading'),
        ...list('images', [['caption', 'studio.field.caption', false, false]]),
      ];
    case 'cases':
      return [
        F('props.heading', 'studio.field.heading'),
        ...list('items', [
          ['title', 'studio.field.itemTitle', false, true],
          ['summary', 'studio.field.itemBody', true, false],
        ]),
      ];
    case 'cta':
      return [
        F('props.heading', 'studio.field.heading', false, true),
        F('props.body', 'studio.field.body', true),
        F('props.primary.label', 'studio.field.primaryCta', false, true),
        ...(section.props.secondary
          ? [F('props.secondary.label', 'studio.field.secondaryCta', false, true)]
          : []),
      ];
    case 'contact_form':
      return [
        F('props.heading', 'studio.field.heading', false, true),
        F('props.body', 'studio.field.body', true),
        ...list('fields', [['label', 'studio.field.fieldLabel', false, true]]),
        F('props.submitLabel', 'studio.field.submitLabel', false, true),
      ];
    case 'faq':
      return [
        F('props.heading', 'studio.field.heading'),
        ...list('items', [
          ['question', 'studio.field.question', false, true],
          ['answer', 'studio.field.answer', true, false],
        ]),
      ];
    case 'extension_block':
      return [
        F('props.fallback.heading', 'studio.field.heading'),
        F('props.fallback.text', 'studio.field.body', true),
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

/**
 * 部品の中の1項目を書き換える update_section の changes / unset を作る。
 * 配列の要素は配列を丸ごと置き換える（編集操作の配列は値として扱うため）。空の任意項目は削除する。
 */
export function fieldChanges(
  section: Section,
  path: string,
  value: string | undefined,
): { changes: Record<string, unknown>; unset?: string[] } {
  const tk = tokens(path);
  const listIdx = tk.findIndex((x) => x.startsWith('['));
  if (listIdx < 0) {
    if (value === undefined || value === '') return { changes: {}, unset: [tk.join('.')] };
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
      if (value === undefined || value === '') delete cur[k];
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
  if (sel.kind === 'scene')
    return ['motion', 'lighting', 'camera', 'background', 'mobile', 'steps', 'hotspots', 'alt'];
  return null;
}

export function scopeFor(sel: Selection, pageId: string): string[] | null {
  if (!sel) return null;
  if (sel.kind === 'section' || sel.kind === 'element') return [`section:${sel.sectionId}`];
  if (sel.kind === 'scene') return [`scene:${pageId}`];
  if (sel.kind === 'page') return [`page:${pageId}`];
  return null;
}

/** 文書の中のセクションを探す */
export function findSection(doc: SiteDocument, sectionId: string) {
  for (const page of doc.pages) {
    const section = page.sections.find((s) => s.id === sectionId);
    if (section) return { page, section };
  }
  return null;
}

/** スマホでの見た目の並び（mobile.order → 元の順） */
export function mobileOrder(sections: Section[]): Section[] {
  return sections
    .map((s, i) => ({ s, i, o: s.layout?.mobile?.order ?? 0 }))
    .sort((a, b) => a.o - b.o || a.i - b.i)
    .map((x) => x.s);
}
