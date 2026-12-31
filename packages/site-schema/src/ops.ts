import { z } from './zod';
import {
  ElementId,
  faultIn,
  GlossaryTerm,
  NavItem,
  OverlayBox,
  Page,
  Scene,
  Section,
  SiteDocument,
  TRANSLATION_KEY,
  TranslationEntry,
  type Fault,
  type SiteDocument as SiteDocumentT,
} from './document';
import { diffDocuments } from './diff';
import { checkTranslationWrite, localizeDocument, translationKeyIndex } from './i18n';
import { SITE_LANGS } from './languages';
import { applyPartial, clone, isPlainObject } from './paths';

const Partial = z
  .record(z.string(), z.unknown())
  .refine(
    (v) => !JSON.stringify(v).match(/"(__proto__|prototype|constructor)"/),
    '不正なキーが含まれています',
  );
const UnsetPaths = z
  .array(z.string().regex(/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/))
  .max(50)
  .optional();

/**
 * 型付きの編集操作。要素は配列の位置ではなく安定IDで指定する。
 * update_* は部分変更（changes）と削除するパス（unset）を持ち、配列は値として丸ごと置き換える。
 */
export const EditOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('update_meta'), changes: Partial, unset: UnsetPaths }),
  z.object({ op: z.literal('update_theme'), changes: Partial, unset: UnsetPaths }),
  z.object({ op: z.literal('set_navigation'), items: z.array(NavItem).max(12) }),
  z.object({ op: z.literal('add_page'), page: Page, index: z.number().int().min(0).optional() }),
  z.object({
    op: z.literal('update_page'),
    pageId: ElementId,
    changes: Partial,
    unset: UnsetPaths,
  }),
  z.object({ op: z.literal('remove_page'), pageId: ElementId }),
  z.object({ op: z.literal('move_page'), pageId: ElementId, toIndex: z.number().int().min(0) }),
  z.object({
    op: z.literal('add_section'),
    pageId: ElementId,
    section: Section,
    index: z.number().int().min(0).optional(),
  }),
  z.object({
    op: z.literal('update_section'),
    pageId: ElementId,
    sectionId: ElementId,
    changes: Partial,
    unset: UnsetPaths,
  }),
  z.object({ op: z.literal('remove_section'), pageId: ElementId, sectionId: ElementId }),
  z.object({
    op: z.literal('move_section'),
    pageId: ElementId,
    sectionId: ElementId,
    toIndex: z.number().int().min(0),
  }),
  z.object({
    /** メインビジュアルの重ね要素の位置と幅（文字は変えない。翻訳版から動かしても原文の文字は変わらない） */
    op: z.literal('set_overlay_box'),
    pageId: ElementId,
    sectionId: ElementId,
    overlayId: ElementId,
    device: z.enum(['desktop', 'mobile']),
    /** null はスマホの位置を PC と同じに戻す（device が mobile のときだけ） */
    box: OverlayBox.nullable(),
  }),
  z.object({
    op: z.literal('set_section_layout'),
    pageId: ElementId,
    sectionId: ElementId,
    device: z.enum(['mobile', 'desktop']),
    layout: z
      .object({
        order: z.number().int().min(-100).max(100).optional(),
        hidden: z.boolean().optional(),
      })
      .nullable(),
  }),
  z.object({ op: z.literal('set_scene'), pageId: ElementId, scene: Scene.nullable() }),
  z.object({
    op: z.literal('update_scene'),
    pageId: ElementId,
    changes: Partial,
    unset: UnsetPaths,
  }),
  /** 言語別の訳を置く・消す（null）。翻訳版の手動の編集・AI の訳・確認（承認）に使う */
  z.object({
    op: z.literal('set_translations'),
    lang: z.enum(SITE_LANGS),
    entries: z.record(z.string().regex(TRANSLATION_KEY), TranslationEntry.nullable()),
  }),
  /** 用語の扱い（原文のまま・決めた訳）を置き換える */
  z.object({ op: z.literal('set_glossary'), items: z.array(GlossaryTerm).max(100) }),
]);
export type EditOp = z.infer<typeof EditOp>;
export const EditOps = z.array(EditOp).min(1).max(200);

export class EditError extends Error {
  constructor(
    message: string,
    public readonly code: 'not_found' | 'invalid' | 'forbidden_field',
    public readonly details?: unknown,
    /** The reason, where people can do something about it. */
    public readonly fault?: Fault,
  ) {
    super(message);
    this.name = 'EditError';
  }
}

/** 変更対象の識別子。例: `section:sec_xxx#props.heading`、`page:pg_xxx#sections`、`theme#colors.primary` */
export type Target = string;

function findPage(doc: SiteDocumentT, pageId: string) {
  const index = doc.pages.findIndex((p) => p.id === pageId);
  if (index < 0) throw new EditError(`ページが見つかりません: ${pageId}`, 'not_found');
  return { page: doc.pages[index]!, index };
}

function findSection(doc: SiteDocumentT, pageId: string, sectionId: string) {
  const { page } = findPage(doc, pageId);
  const index = page.sections.findIndex((s) => s.id === sectionId);
  if (index < 0) throw new EditError(`セクションが見つかりません: ${sectionId}`, 'not_found');
  return { page, section: page.sections[index]!, index };
}

/** ページの update で変更できる項目（ID・セクション・シーンは専用の操作で扱う）。 */
const PAGE_EDITABLE = new Set(['slug', 'title', 'description', 'kind', 'seo']);
/** セクションの update で変更できる項目。 */
const SECTION_EDITABLE = new Set(['props', 'factKeys', 'style']);

function assertEditable(paths: string[], allowed: Set<string>, what: string) {
  for (const p of paths) {
    const root = p.split('.')[0]!;
    if (!allowed.has(root))
      throw new EditError(`${what}の「${root}」はこの操作で変更できません`, 'forbidden_field');
  }
}

/** A page comes and goes with everything on it. */
const wholePage = (page: Page): Target[] => [
  'pages',
  `page:${page.id}`,
  `scene:${page.id}`,
  ...page.sections.map((s) => `section:${s.id}`),
];

function moveInArray<T>(arr: T[], from: number, to: number) {
  const [item] = arr.splice(from, 1);
  arr.splice(Math.min(to, arr.length), 0, item!);
}

interface ApplyOneResult {
  inverse: EditOp[];
  targets: Target[];
}

function applyOne(doc: SiteDocumentT, op: EditOp): ApplyOneResult {
  switch (op.op) {
    case 'update_meta':
    case 'update_theme': {
      const key = op.op === 'update_meta' ? 'meta' : 'theme';
      const r = applyPartial(doc[key] as Record<string, unknown>, op.changes, op.unset);
      return {
        inverse: [{ op: op.op, changes: r.inverseChanges, unset: r.inverseUnset }],
        targets: r.paths.map((p) => `${key}#${p}`),
      };
    }
    case 'set_navigation': {
      const before = clone(doc.navigation.items);
      doc.navigation.items = clone(op.items);
      return { inverse: [{ op: 'set_navigation', items: before }], targets: ['navigation'] };
    }
    case 'add_page': {
      if (doc.pages.some((p) => p.id === op.page.id))
        throw new EditError(`同じIDのページがあります: ${op.page.id}`, 'invalid');
      const index = Math.min(op.index ?? doc.pages.length, doc.pages.length);
      doc.pages.splice(index, 0, clone(op.page));
      return {
        inverse: [{ op: 'remove_page', pageId: op.page.id }],
        targets: wholePage(op.page),
      };
    }
    case 'update_page': {
      const { page } = findPage(doc, op.pageId);
      const r = applyPartial(page as unknown as Record<string, unknown>, op.changes, op.unset);
      assertEditable(r.paths, PAGE_EDITABLE, 'ページ');
      return {
        inverse: [
          {
            op: 'update_page',
            pageId: op.pageId,
            changes: r.inverseChanges,
            unset: r.inverseUnset,
          },
        ],
        targets: r.paths.map((p) => `page:${op.pageId}#${p}`),
      };
    }
    case 'remove_page': {
      const { page, index } = findPage(doc, op.pageId);
      doc.pages.splice(index, 1);
      return {
        inverse: [{ op: 'add_page', page: clone(page), index }],
        targets: wholePage(page),
      };
    }
    case 'move_page': {
      const { index } = findPage(doc, op.pageId);
      moveInArray(doc.pages, index, op.toIndex);
      return {
        inverse: [{ op: 'move_page', pageId: op.pageId, toIndex: index }],
        targets: ['pages'],
      };
    }
    case 'add_section': {
      const { page } = findPage(doc, op.pageId);
      const index = Math.min(op.index ?? page.sections.length, page.sections.length);
      page.sections.splice(index, 0, clone(op.section));
      return {
        inverse: [{ op: 'remove_section', pageId: op.pageId, sectionId: op.section.id }],
        targets: [`page:${op.pageId}#sections`, `section:${op.section.id}`],
      };
    }
    case 'update_section': {
      const { section } = findSection(doc, op.pageId, op.sectionId);
      const r = applyPartial(section as unknown as Record<string, unknown>, op.changes, op.unset);
      assertEditable(r.paths, SECTION_EDITABLE, 'セクション');
      return {
        inverse: [
          {
            op: 'update_section',
            pageId: op.pageId,
            sectionId: op.sectionId,
            changes: r.inverseChanges,
            unset: r.inverseUnset,
          },
        ],
        targets: r.paths.map((p) => `section:${op.sectionId}#${p}`),
      };
    }
    case 'remove_section': {
      const { page, section, index } = findSection(doc, op.pageId, op.sectionId);
      page.sections.splice(index, 1);
      return {
        inverse: [{ op: 'add_section', pageId: op.pageId, section: clone(section), index }],
        targets: [`page:${op.pageId}#sections`, `section:${op.sectionId}`],
      };
    }
    case 'move_section': {
      const { page, index } = findSection(doc, op.pageId, op.sectionId);
      moveInArray(page.sections, index, op.toIndex);
      return {
        inverse: [
          { op: 'move_section', pageId: op.pageId, sectionId: op.sectionId, toIndex: index },
        ],
        targets: [`page:${op.pageId}#sections`],
      };
    }
    case 'set_overlay_box': {
      const { section } = findSection(doc, op.pageId, op.sectionId);
      if (section.type !== 'hero')
        throw new EditError('重ね要素はメインビジュアルにだけ置けます', 'invalid');
      const o = section.props.overlays?.find((x) => x.id === op.overlayId);
      if (!o) throw new EditError(`重ね要素が見つかりません: ${op.overlayId}`, 'not_found');
      if (op.box && op.box.x + op.box.w > 100.0001)
        throw new EditError('重ね要素がメインビジュアルの外にはみ出します', 'invalid');
      const before =
        op.device === 'mobile' ? (o.mobileBox ? clone(o.mobileBox) : null) : clone(o.box);
      if (op.device === 'desktop') {
        if (!op.box) throw new EditError('PC の位置は省略できません', 'invalid');
        o.box = clone(op.box);
      } else if (op.box) o.mobileBox = clone(op.box);
      else delete o.mobileBox;
      return {
        inverse: [{ ...op, box: before }],
        targets: [`section:${op.sectionId}#props.overlays`],
      };
    }
    case 'set_section_layout': {
      const { section } = findSection(doc, op.pageId, op.sectionId);
      const before = section.layout?.[op.device] ?? null;
      const layout = { ...(section.layout ?? {}) };
      if (op.layout === null || Object.keys(op.layout).length === 0) delete layout[op.device];
      else layout[op.device] = clone(op.layout);
      if (Object.keys(layout).length === 0) delete section.layout;
      else section.layout = layout;
      return {
        inverse: [
          {
            op: 'set_section_layout',
            pageId: op.pageId,
            sectionId: op.sectionId,
            device: op.device,
            layout: clone(before),
          },
        ],
        targets: [`section:${op.sectionId}#layout.${op.device}`],
      };
    }
    case 'set_scene': {
      const { page } = findPage(doc, op.pageId);
      const before = page.scene ? clone(page.scene) : null;
      if (op.scene) page.scene = clone(op.scene);
      else delete page.scene;
      return {
        inverse: [{ op: 'set_scene', pageId: op.pageId, scene: before }],
        targets: [`scene:${op.pageId}`],
      };
    }
    case 'set_translations': {
      // 訳として書けるのは、原文に実在する訳せる項目（または言語ごとの 3D の設定）だけ。構造の変更・存在しない要素・
      // 型の違う値・プロトタイプの名前は、ほかの操作ごと断る（applyOps は途中まで適用した文書を返さない）
      const index = translationKeyIndex(doc);
      for (const [key, entry] of Object.entries(op.entries)) {
        const problem = checkTranslationWrite(doc, op.lang, key, entry ? entry.v : null, index);
        if (problem)
          throw new EditError(
            `訳として保存できない項目です（${TRANSLATION_PROBLEM[problem]}）: ${key.slice(0, 120)}`,
            problem === 'not_found' ? 'not_found' : 'invalid',
            { key: key.slice(0, 200), lang: op.lang, problem },
          );
      }
      const all = (doc.translations ??= {});
      const map = (all[op.lang] ??= {});
      const before: Record<string, z.infer<typeof TranslationEntry> | null> = {};
      for (const [key, entry] of Object.entries(op.entries)) {
        before[key] = map[key] ? clone(map[key]!) : null;
        if (entry) map[key] = clone(entry);
        else delete map[key];
      }
      if (Object.keys(map).length === 0) delete all[op.lang];
      if (Object.keys(all).length === 0) delete doc.translations;
      return {
        inverse: [{ op: 'set_translations', lang: op.lang, entries: before }],
        targets: Object.keys(op.entries).map((k) => `translation:${op.lang}#${k}`),
      };
    }
    case 'set_glossary': {
      const before = clone(doc.glossary ?? []);
      if (op.items.length) doc.glossary = clone(op.items);
      else delete doc.glossary;
      return { inverse: [{ op: 'set_glossary', items: before }], targets: ['glossary'] };
    }
    case 'update_scene': {
      const { page } = findPage(doc, op.pageId);
      if (!page.scene) throw new EditError('このページには3D演出がありません', 'not_found');
      const r = applyPartial(
        page.scene as unknown as Record<string, unknown>,
        op.changes,
        op.unset,
      );
      if (r.paths.some((p) => p === 'id' || p.startsWith('id.')))
        throw new EditError('シーンIDは変更できません', 'forbidden_field');
      return {
        inverse: [
          {
            op: 'update_scene',
            pageId: op.pageId,
            changes: r.inverseChanges,
            unset: r.inverseUnset,
          },
        ],
        targets: r.paths.map((p) => `scene:${op.pageId}#${p}`),
      };
    }
  }
}

export interface ApplyResult {
  document: SiteDocumentT;
  /** 適用した順の逆操作を逆順に並べたもの。そのまま適用すると元に戻る。 */
  inverse: EditOp[];
  targets: Target[];
}

/**
 * 操作を順に適用し、結果をスキーマで検証する。元の文書は変更しない。
 * 1件でも失敗したら全体を中止する（部分適用はしない）。
 */
export function applyOps(doc: SiteDocumentT, opsInput: unknown): ApplyResult {
  if (hasForbiddenKey(opsInput)) throw new EditError('不正なキーが含まれています', 'invalid');
  const parsed = EditOps.safeParse(opsInput);
  if (!parsed.success) {
    const { issues } = parsed.error;
    throw new EditError('編集操作の形式が不正です', 'invalid', issues, faultIn(issues, opsInput));
  }
  const work = clone(doc);
  const inverse: EditOp[] = [];
  const targets = new Set<Target>();
  for (const op of parsed.data) {
    const r = applyOne(work, op);
    inverse.unshift(...r.inverse);
    r.targets.forEach((t) => targets.add(t));
  }
  const validated = SiteDocument.safeParse(work);
  if (!validated.success) {
    throw new EditError(
      '編集後の設計データが検証に合格しませんでした',
      'invalid',
      validated.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      faultIn(validated.error.issues, work),
    );
  }
  // 訳を書き換えた言語は、訳を当てた文書も設計データの検証に合格すること（文字数の上限・項目の形）
  const langs = new Set(
    parsed.data.flatMap((o) =>
      o.op === 'set_translations' && Object.values(o.entries).some((e) => e) ? [o.lang] : [],
    ),
  );
  for (const lang of langs) {
    const translated = localizeDocument(validated.data, lang);
    const localized = SiteDocument.safeParse(translated);
    if (!localized.success)
      throw new EditError(
        '訳を当てた設計データが検証に合格しませんでした',
        'invalid',
        localized.error.issues.map((i) => ({
          lang,
          path: i.path.join('.'),
          message: i.message,
        })),
        faultIn(localized.error.issues, translated),
      );
  }
  return { document: validated.data, inverse, targets: [...targets] };
}

const TRANSLATION_PROBLEM = {
  unsafe: '使えない名前を含みます',
  format: 'キーの書式が正しくありません',
  default_lang: '既定の言語には訳を持てません',
  unknown_lang: 'サイトに追加していない言語です',
  not_found: '原文に該当する要素がありません',
  not_translatable: '訳せる項目ではありません（構造・リンク先・素材などは全言語共通です）',
  type: '値の型が項目に合いません',
} as const;

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

/**
 * JSON 由来の入力に含まれるプロトタイプ汚染用のキーを検出する（検証前の生データに対して使う）。
 * zod などの検証は own property の __proto__ を黙って捨てる（受け付けてしまう）ため、検証の前に呼ぶ。
 * 深すぎる入力（64段を超える）も調べきれないため不正として扱う。
 */
export function hasForbiddenKey(v: unknown, depth = 0): boolean {
  if (typeof v !== 'object' || v === null) return false;
  if (depth > 64) return true;
  if (Array.isArray(v)) return v.some((x) => hasForbiddenKey(x, depth + 1));
  return Object.keys(v).some(
    (k) => FORBIDDEN_KEYS.has(k) || hasForbiddenKey((v as Record<string, unknown>)[k], depth + 1),
  );
}

/** 2つの対象が重なるか（同一、または一方が他方の親）。 */
export function targetsOverlap(a: Target, b: Target): boolean {
  if (a === b) return true;
  const [ea, pa = ''] = a.split('#');
  const [eb, pb = ''] = b.split('#');
  // A translation comes and goes with its element: `translation:en#section:sec_1.props.heading`
  if ((!pa && pb.startsWith(`${ea}.`)) || (!pb && pa.startsWith(`${eb}.`))) return true;
  if (ea !== eb) return false;
  if (!pa || !pb) return true;
  return pa.startsWith(`${pb}.`) || pb.startsWith(`${pa}.`);
}

export function overlappingTargets(a: Target[], b: Target[]): Target[] {
  return a.filter((x) => b.some((y) => targetsOverlap(x, y)));
}

/**
 * What the change from `before` to `after`, which touches `mine`, has in common with the changes of
 * others: the same places, and the translations of what goes with it. Taking an entry out of a list
 * touches the list, and its target does not tell which texts are gone.
 */
export function clashingTargets(
  mine: Target[],
  theirs: Target[],
  before: SiteDocumentT,
  after: SiteDocumentT,
): Target[] {
  const same = overlappingTargets(mine, theirs);
  const translations = theirs.flatMap((target) => {
    const [, lang, key] = /^translation:(\w+)#(.+)$/.exec(target) ?? [];
    return lang && key ? [{ target, lang, key }] : [];
  });
  if (!translations.length) return same;
  const had = translationKeyIndex(before);
  const has = translationKeyIndex(after);
  const speaks = (doc: SiteDocumentT, lang: string) =>
    !!doc.meta.languages?.some((l) => l.lang === lang);
  const gone = translations.filter(
    ({ target, lang, key }) =>
      ((had.has(key) && !has.has(key)) || (speaks(before, lang) && !speaks(after, lang))) &&
      !mine.some((m) => targetsOverlap(m, target)),
  );
  return [...same, ...gone.map((t) => t.target)];
}

/**
 * The places where two versions of a document differ, called like the targets of the edits that lead from one to the
 * other. For versions of which nobody knows the edits in between: a restored one, or what others have saved.
 */
export function changedTargets(before: SiteDocumentT, after: SiteDocumentT): Target[] {
  const targets = diffDocuments(before, after).flatMap((c): Target[] => {
    const path = c.path ? `#${c.path}` : '';
    switch (c.scope) {
      case 'navigation':
      case 'glossary':
        return [c.scope];
      case 'meta':
      case 'theme':
        return [`${c.scope}${path}`];
      case 'translation':
        return Object.keys(c.after as object).map((key) => `translation:${c.lang}#${key}`);
      case 'scene':
        return [`scene:${c.pageId}${path}`];
      case 'page':
        if (c.kind === 'moved') return ['pages'];
        return c.kind === 'modified'
          ? [`page:${c.pageId}${path}`]
          : wholePage((c.after ?? c.before) as Page);
      case 'section': {
        const order = `page:${c.pageId}#sections`;
        if (c.kind === 'moved') return [order];
        const section = `section:${c.sectionId}${path}`;
        return c.kind === 'modified' ? [section] : [order, section];
      }
    }
  });
  return [...new Set(targets)];
}

export { isPlainObject };
