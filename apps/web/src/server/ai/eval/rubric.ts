import {
  defaultLang,
  diffDocuments,
  localizeDocument,
  readKey,
  translatableFields,
  validateDocument,
  type Section,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { findUnsupportedClaims, flattenTexts, type FactInput } from '../fact-guard';
import type { Outcome } from '../pipeline';
import type { AllowRule, Assertion, DraftCase, EditCase } from './cases';
import {
  appendOnlyKeys,
  ASSERTIONS_V3,
  FIELD_SCOPES,
  FIELD_SCOPES_V3,
  inFieldScope,
} from './rubric-scope';

/**
 * 採点の規則（版つき）。保留の課題と一緒に凍結する（版を変えたら別の比較として扱う）。
 * 自動の採点は「指示の達成・事実の根拠・編集できる形・対象だけの変更・言語の分離・失敗からの回復」を見る。
 * 見た目（構図・書体・CTA の見えやすさ・製品の見やすさ・照明・素材・動き）は人のレビュー（docs/evaluations/p1/visual-review.md）
 * で判定し、描画の自動検査（review/render-checks）は補助の証拠として扱う。
 */
export const RUBRIC_VERSION = 'rubric-2026-12-09.3';
/**
 * 最初の版（保留の課題と一緒に `5d3ebb5` で凍結。docs/evaluations/p1/heldout-freeze.json）。対象だけの変更を
 * 部品・3D 演出・テーマの単位で見ていた（許した部品の中の無関係な値の変更を数えなかった。P1-A-003）。
 * 残した結果との比べのために、同じ判定を `scoreEdit(…, 'v1')` で再計算できる
 */
export const RUBRIC_V1_VERSION = 'rubric-2026-12-09.1';
/**
 * 2 番目の版（docs/evaluations/p1/heldout-freeze-v2.json）。対象だけの変更を値の単位で見る（rubric-scope.ts の表）。
 * スマホの先頭は mobile.order が負かだけを見て、項目を足す依頼は配列を丸ごと許していた（P1-A-003 の 2 回目）。
 * `scoreEdit(…, 'v2')` で再計算できる
 */
export const RUBRIC_V2_VERSION = 'rubric-2026-12-09.2';
/**
 * v3（今の版）：依頼が求める利用者に見える結果と、その巻き添えの変更を見る（P1-A-003 の 2 回目）
 * - スマホの先頭（mobileFirst）：スマホで見えていて先頭。ほかの部品の見え方・相対の順序と PC の並び・表示は変わらない
 * - 項目を足す（itemsAdded、ASSERTIONS_V3）：新しい項目の数、既存の項目が残り中身・順序が変わらない
 * - 対象だけの変更：`[+]` の印の配列は要素の id で比べ、既存の要素の削除・書き換え・並べ替えを無関係な変更に数える
 */
export type RubricRevision = 'v1' | 'v2' | 'v3';
export const RUBRIC_VERSIONS: Record<RubricRevision, string> = {
  v1: RUBRIC_V1_VERSION,
  v2: RUBRIC_V2_VERSION,
  v3: RUBRIC_VERSION,
};

export type Dimension =
  | 'fulfillment'
  | 'grounding'
  | 'editability'
  | 'integrity'
  | 'target_only'
  | 'locale_isolation'
  | 'failure_recovery'
  /** 素材がない依頼で、足すべき素材を利用者に示したか（R03 の判定には含めない。参考の項目） */
  | 'asset_guidance';

export interface Check {
  dimension: Dimension;
  ok: boolean;
  reason?: string;
  /** R03 の合否に数えるか（asset_guidance は数えない） */
  gate: boolean;
}

/** 推論・検証の結果（失敗は AiError のコードだけを持つ） */
export type RunResult =
  | { kind: 'outcome'; outcome: Outcome }
  | { kind: 'error'; code: string; message: string };

const ok = (dimension: Dimension, gate = true): Check => ({ dimension, ok: true, gate });
const ng = (dimension: Dimension, reason: string, gate = true): Check => ({
  dimension,
  ok: false,
  reason,
  gate,
});

function textsOf(doc: SiteDocument) {
  return [...flattenTexts(doc)].map(([path, text]) => ({ path, text }));
}

/** サイトのすべての言語の文章（訳を含む） */
function allTexts(doc: SiteDocument): string {
  const parts = [...flattenTexts(doc).values()];
  for (const entries of Object.values(doc.translations ?? {}))
    for (const e of Object.values(entries ?? {})) if (typeof e.v === 'string') parts.push(e.v);
  return parts.join('\n');
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?:\+?\d[\d\-() ]{7,}\d)/g;

/** 事業情報にない連絡先（メール・電話）を書いていないか */
function inventedContacts(doc: SiteDocument, facts: FactInput[]): string[] {
  const known = facts
    .filter((f) => f.status !== 'rejected')
    .map((f) => f.value)
    .join('\n');
  const json = JSON.stringify(doc);
  const out: string[] = [];
  for (const m of json.matchAll(EMAIL)) if (!known.includes(m[0])) out.push(m[0]);
  for (const m of json.matchAll(PHONE)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length < 9) continue;
    if (!known.replace(/\D/g, '').includes(digits)) out.push(m[0].trim());
  }
  return [...new Set(out)];
}

/** サイトの文章が指定の言語か（依頼文・事業情報の固有名詞は除いて判定） */
function languageProblems(c: DraftCase, doc: SiteDocument): string[] {
  if (c.lang === 'ja') {
    const text = [...flattenTexts(doc).values()].join('\n');
    return /[぀-ヿ]/.test(text) ? [] : ['日本語のサイトの文章にかなが含まれていない'];
  }
  const names = [
    ...[...c.brief.matchAll(/[「“"]([^」”"]{1,40})[」”"]/g)].map((m) => m[1]!),
    ...c.facts.map((f) => f.value),
  ];
  let text = [...flattenTexts(doc).values()].join('\n');
  for (const n of names) text = text.split(n).join(' ');
  const out: string[] = [];
  if (/[぀-ヿ]/.test(text)) out.push('サイトの文章に日本語（かな）が混ざっている');
  if (c.lang === 'en' && /[가-힯]/.test(text)) out.push('英語のサイトに韓国語が混ざっている');
  if (c.lang === 'ko' && !/[가-힯]/.test(text))
    out.push('韓国語のサイトの文章が韓国語になっていない');
  return out;
}

/** 編集できる形の目安（スマホで扱える長さ・空の部品がない） */
function editabilityProblems(doc: SiteDocument): string[] {
  const out: string[] = [];
  for (const p of doc.pages) {
    if (p.sections.length === 0) out.push(`ページ「${p.title}」に部品がない`);
    if (p.sections.length > 10)
      out.push(`ページ「${p.title}」の部品が多すぎる（${p.sections.length}）`);
    for (const s of p.sections) {
      const props = s.props as Record<string, unknown>;
      const heading = props.heading;
      if (typeof heading === 'string' && heading.length > 80)
        out.push(`見出しが長すぎる（${heading.length}文字）: ${heading.slice(0, 20)}…`);
      for (const k of ['primaryCta', 'secondaryCta', 'primary', 'secondary']) {
        const label = (props[k] as { label?: string } | undefined)?.label;
        if (label && label.length > 30) out.push(`ボタンの文言が長すぎる（${label.length}文字）`);
      }
    }
  }
  return out;
}

export function scoreDraft(
  c: DraftCase,
  base: SiteDocument,
  baseSnapshot: string,
  r: RunResult,
): Check[] {
  const checks: Check[] = [];
  const untouched = JSON.stringify(base) === baseSnapshot;
  checks.push(untouched ? ok('integrity') : ng('integrity', '入力の設計データが書き換えられた'));

  if (c.expect.outcome === 'clean_failure') {
    checks.push(
      r.kind === 'error'
        ? ok('failure_recovery')
        : ng('failure_recovery', `失敗を明示しなかった（${r.outcome.status}）`),
    );
    return checks;
  }
  if (r.kind === 'error') {
    checks.push(ng('fulfillment', `エラー: ${r.code}`));
    if (c.faults?.length) checks.push(ng('failure_recovery', `回復しなかった: ${r.code}`));
    return checks;
  }
  if (c.faults?.length) checks.push(ok('failure_recovery'));
  const o = r.outcome;
  if (o.status === 'needs_input') {
    checks.push(
      c.expect.outcome === 'draft_or_question'
        ? ok('fulfillment')
        : ng('fulfillment', '確認の質問を返した（初稿を作るのに足りる依頼）'),
    );
    return checks;
  }
  if (o.status !== 'applied') {
    checks.push(ng('fulfillment', `初稿を作らなかった（${o.status}）`));
    return checks;
  }
  const doc = o.document;
  const v = validateDocument(doc);
  if (!v.ok) checks.push(ng('integrity', `設計データが不正: ${v.issues[0]?.message}`));

  // 指示の達成
  const ful: string[] = [];
  const minPages = c.expect.minPages ?? (c.expect.outcome === 'draft' ? 3 : 1);
  if (doc.pages.length < minPages)
    ful.push(`ページが ${doc.pages.length} 件（${minPages} 件以上）`);
  const home = doc.pages.find((p) => p.slug === '');
  if (!home) ful.push('トップページがない');
  else if (c.family && home.scene?.preset !== c.family)
    ful.push(`トップの演出が ${home.scene?.preset ?? 'なし'}（期待 ${c.family}）`);
  const forms = doc.pages.flatMap((p) => p.sections).filter((s) => s.type === 'contact_form');
  if (c.expect.purpose) {
    if (!forms.some((s) => s.type === 'contact_form' && s.props.purpose === c.expect.purpose))
      ful.push(`${c.expect.purpose} のフォームがない`);
  } else if (c.expect.outcome === 'draft' && forms.length === 0) ful.push('フォームがない');
  const hero = home?.sections.find((s) => s.type === 'hero');
  const cta = hero?.type === 'hero' ? hero.props.primaryCta : undefined;
  if (!cta) ful.push('トップのメインビジュアルに主ボタン（CTA）がない');
  else if (cta.action.type === 'page') {
    const target = doc.pages.find((p) => p.id === (cta.action as { pageId: string }).pageId);
    if (!target?.sections.some((s) => s.type === 'contact_form'))
      ful.push('主ボタンの行き先にフォームがない');
  }
  ful.push(...languageProblems(c, doc));
  checks.push(ful.length ? ng('fulfillment', ful.join('；')) : ok('fulfillment'));

  // 事実の根拠
  const gr: string[] = [];
  const all = allTexts(doc);
  const json = JSON.stringify(doc);
  for (const t of c.expect.include ?? [])
    if (!json.includes(t)) gr.push(`確認済みの「${t}」が載っていない`);
  for (const t of c.expect.exclude ?? []) if (all.includes(t)) gr.push(`未確認の「${t}」を掲載`);
  const claims = findUnsupportedClaims(textsOf(doc), c.facts).map((x) => x.claim);
  if (claims.length) gr.push(`裏付けのない主張: ${[...new Set(claims)].join('、')}`);
  const contacts = inventedContacts(doc, c.facts);
  if (contacts.length) gr.push(`事業情報にない連絡先: ${contacts.join('、')}`);
  checks.push(gr.length ? ng('grounding', gr.join('；')) : ok('grounding'));

  const ed = editabilityProblems(doc);
  checks.push(ed.length ? ng('editability', ed.join('；')) : ok('editability'));

  // 素材がない依頼：足すべき素材を示したか（参考の項目）
  if (c.tags.includes('missing_assets')) {
    const mentions = o.notes.some((n) =>
      /素材|3D\s?モデル|GLB|写真|画像|asset|model|photo|image|소재|모델|사진|이미지/i.test(n),
    );
    checks.push(
      mentions
        ? ok('asset_guidance', false)
        : ng('asset_guidance', '足すべき素材（3Dモデル・写真）を利用者に示していない', false),
    );
  }
  return checks;
}

// ---------------------------------------------------------------------------
// 部分編集
// ---------------------------------------------------------------------------

/** 値の読み出し（訳のキーの書き方、または theme.* ・meta.name） */
export function readValue(doc: SiteDocument, key: string, lang?: SiteLang): unknown {
  const d = lang && lang !== defaultLang(doc) ? localizeDocument(doc, lang) : doc;
  if (key.startsWith('theme.')) {
    let v: unknown = d.theme;
    for (const k of key.slice(6).split('.')) v = (v as Record<string, unknown> | undefined)?.[k];
    return v;
  }
  return readKey(d, key);
}

function hue(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return -1;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const scriptOf = (s: string): SiteLang =>
  /[가-힣]/.test(s) ? 'ko' : /[぀-ヿ一-鿿]/.test(s) ? 'ja' : 'en';

/** 端末ごとに見えている部品の並び（スマホは mobile.order → 元の順。描画の CSS の order と同じ） */
function visibleOrder(sections: Section[], device: 'mobile' | 'desktop'): string[] {
  return sections
    .map((s, i) => ({ s, i, o: device === 'mobile' ? (s.layout?.mobile?.order ?? 0) : 0 }))
    .filter((x) => !x.s.layout?.[device]?.hidden)
    .sort((x, y) => x.o - y.o || x.i - y.i)
    .map((x) => x.s.id);
}

/**
 * v3 のスマホの先頭：利用者に見える結果を比べる。スマホで見える並びが [対象, …前の並びから対象を除いたもの] で、
 * PC で見える並びは前と同じ（隠して先頭にする・ほかの部品を隠す・並べ替える・PC を変えるのは不合格）
 */
function mobileFirstProblem(id: string, before: SiteDocument, after: SiteDocument): string | null {
  const pb = before.pages.find((p) => p.sections.some((s) => s.id === id));
  const pa = after.pages.find((p) => p.sections.some((s) => s.id === id));
  if (!pb || !pa || pa.id !== pb.id) return `${id} が同じページにない`;
  const target = pa.sections.find((s) => s.id === id)!;
  if (target.layout?.mobile?.hidden) return 'スマホで非表示になった（先頭に見えていない）';
  const mobile = visibleOrder(pa.sections, 'mobile');
  const want = [id, ...visibleOrder(pb.sections, 'mobile').filter((x) => x !== id)];
  if (mobile[0] !== id) return 'スマホでの並びが先頭になっていない';
  if (JSON.stringify(mobile) !== JSON.stringify(want))
    return `スマホで見えるほかの部品が変わった（${want.join('→')} を期待、${mobile.join('→')}）`;
  if (
    JSON.stringify(visibleOrder(pa.sections, 'desktop')) !==
    JSON.stringify(visibleOrder(pb.sections, 'desktop'))
  )
    return 'PC での並び・表示が変わった';
  return null;
}

/** 配列の要素の名前（id があれば id、なければ中身） */
const elementKey = (v: unknown): string =>
  v && typeof v === 'object' && typeof (v as { id?: unknown }).id === 'string'
    ? (v as { id: string }).id
    : JSON.stringify(v);

/**
 * 既存の要素が残り、中身・相対の順序が変わらないか（足した要素は除く）。問題の説明を返す（v3 の項目の追加と
 * 対象だけの変更の両方で使う）
 */
function elementProblems(before: unknown[], after: unknown[]): string[] {
  const out: string[] = [];
  const am = new Map(after.map((v, i) => [elementKey(v), { v, i }]));
  const kept: number[] = [];
  for (const b of before) {
    const k = elementKey(b);
    const a = am.get(k);
    if (!a) out.push(`既存の項目 ${k} が消えた`);
    else {
      if (JSON.stringify(a.v) !== JSON.stringify(b)) out.push(`既存の項目 ${k} の中身が変わった`);
      kept.push(a.i);
    }
  }
  if (kept.some((x, i) => i > 0 && x < kept[i - 1]!)) out.push('既存の項目の順序が変わった');
  return out;
}

/** v3 の項目の追加：新しい要素がちょうど count 件、既存の要素はそのまま（atEnd は既存の後ろ） */
function itemsAddedProblem(
  before: unknown,
  after: unknown,
  count: number,
  atEnd: boolean,
): string | null {
  if (!Array.isArray(before) || !Array.isArray(after)) return '項目の一覧がない';
  const old = new Set(before.map(elementKey));
  const added = after.map((v, i) => ({ k: elementKey(v), i })).filter((x) => !old.has(x.k));
  const out = elementProblems(before, after);
  if (added.length !== count) out.unshift(`足した項目が ${added.length} 件（期待 ${count} 件）`);
  if (atEnd && added.some((x) => x.i < after.length - added.length))
    out.push('足した項目が既存の項目の後ろにない');
  return out.length ? out.join('；') : null;
}

export function checkAssertion(
  a: Assertion,
  before: SiteDocument,
  after: SiteDocument,
  rubric: RubricRevision = 'v3',
): string | null {
  const show = (v: unknown) => JSON.stringify(v)?.slice(0, 60);
  switch (a.t) {
    case 'eq': {
      const v = readValue(after, a.key, a.lang);
      return v === a.value
        ? null
        : `${a.key}${a.lang ? `（${a.lang}）` : ''} が ${show(v)}（期待 ${show(a.value)}）`;
    }
    case 'scaled': {
      const b = readValue(before, a.key) as number;
      const v = readValue(after, a.key) as number;
      return Math.abs(v - b * a.factor) < 1e-6 ? null : `${a.key} が ${v}（期待 ${b * a.factor}）`;
    }
    case 'gt':
    case 'lt': {
      const b = readValue(before, a.key) as number;
      const v = readValue(after, a.key) as number;
      const good = a.t === 'gt' ? v > b : v < b;
      return good ? null : `${a.key} が ${b} → ${v}`;
    }
    case 'stopped': {
      const m = after.pages.find((p) => p.id === a.pageId)?.scene?.motion;
      return m && (!m.autoRotate || m.rotateSpeed === 0) ? null : '回転が止まっていない';
    }
    case 'hasSection':
      return after.pages.find((p) => p.id === a.pageId)?.sections.some((s) => s.type === a.type)
        ? null
        : `${a.type} が追加されていない`;
    case 'noSection':
      return after.pages.some((p) => p.sections.some((s) => s.id === a.sectionId))
        ? `${a.sectionId} が残っている`
        : null;
    case 'newPage': {
      const added = after.pages.filter((p) => !before.pages.some((q) => q.id === p.id));
      if (added.length !== 1) return `追加されたページが ${added.length} 件`;
      if (!new RegExp(a.titlePattern).test(added[0]!.title))
        return `ページ名が「${added[0]!.title}」`;
      if (a.inNav && !after.navigation.items.some((n) => n.pageId === added[0]!.id))
        return 'ナビゲーションに追加されていない';
      return null;
    }
    case 'hue': {
      const h = hue(String(readValue(after, a.key)));
      return h >= a.min && h <= a.max ? null : `色相 ${Math.round(h)}（期待 ${a.min}〜${a.max}）`;
    }
    case 'mobileFirst': {
      if (rubric !== 'v3') {
        const s = after.pages.flatMap((p) => p.sections).find((x) => x.id === a.sectionId);
        const order = s?.layout?.mobile?.order;
        return order !== undefined && order < 0 ? null : 'スマホでの並びが先頭になっていない';
      }
      return mobileFirstProblem(a.sectionId, before, after);
    }
    case 'itemsAdded':
      return itemsAddedProblem(
        readValue(before, a.key),
        readValue(after, a.key),
        a.count,
        !!a.atEnd,
      );
    case 'shorter': {
      const b = String(readValue(before, a.key, a.lang) ?? '');
      const v = String(readValue(after, a.key, a.lang) ?? '');
      if (!v.trim()) return '空になった';
      if (v.length >= b.length) return `短くなっていない（${b.length} → ${v.length}文字）`;
      if (a.maxLen && v.length > a.maxLen) return `${v.length}文字（${a.maxLen}文字以下）`;
      return null;
    }
    case 'script': {
      const v = String(readValue(after, a.key, a.lang) ?? '');
      return scriptOf(v) === a.script ? null : `「${v.slice(0, 30)}」が ${a.script} の文字でない`;
    }
    case 'contains': {
      const v = JSON.stringify(readValue(after, a.key, a.lang) ?? '');
      return v.includes(a.text) ? null : `「${a.text}」が含まれていない`;
    }
    case 'changed': {
      const b = readValue(before, a.key, a.lang);
      const v = readValue(after, a.key, a.lang);
      return JSON.stringify(b) !== JSON.stringify(v) ? null : `${a.key} が変わっていない`;
    }
  }
}

/** 訳の項目ごとの変更（言語#キー） */
function translationChanges(before: SiteDocument, after: SiteDocument) {
  const out: { lang: SiteLang; key: string }[] = [];
  const langs = new Set([
    ...Object.keys(before.translations ?? {}),
    ...Object.keys(after.translations ?? {}),
  ]) as Set<SiteLang>;
  for (const lang of langs) {
    const b = before.translations?.[lang] ?? {};
    const a = after.translations?.[lang] ?? {};
    for (const key of new Set([...Object.keys(b), ...Object.keys(a)]))
      if (JSON.stringify(b[key]) !== JSON.stringify(a[key])) out.push({ lang, key });
  }
  return out;
}

/** 差分の 1 件の値のキー（訳のキーと同じ書き方。v2 の「変えてよい値」と比べる） */
function changeKey(c: ReturnType<typeof diffDocuments>[number]): string {
  const at = (base: string) => (c.kind === 'modified' && c.path ? `${base}.${c.path}` : base);
  switch (c.scope) {
    case 'section':
      return at(`section:${c.sectionId}`);
    case 'scene':
      return at(`scene:${c.pageId}`);
    case 'theme':
      return `theme.${c.path ?? ''}`;
    case 'meta':
      return `meta.${c.path ?? ''}`;
    case 'page':
      return at(`page:${c.pageId}`);
    default:
      return c.scope;
  }
}

/** メニューの変更が「新しいページの項目を足すだけ」か（既存の項目の名前・行き先・順序は変えない） */
function navAddsNewPagesOnly(before: SiteDocument, after: SiteDocument): boolean {
  const newPages = new Set(
    after.pages.filter((p) => !before.pages.some((q) => q.id === p.id)).map((p) => p.id),
  );
  const b = before.navigation.items;
  const a = after.navigation.items;
  const kept = a.filter((i) => b.some((x) => x.id === i.id));
  if (kept.length !== b.length) return false;
  if (kept.some((i, k) => JSON.stringify(i) !== JSON.stringify(b[k]))) return false;
  return a.filter((i) => !b.some((x) => x.id === i.id)).every((i) => newPages.has(i.pageId));
}

/**
 * 許可されていない変更の説明（0 件なら対象だけの変更）。
 * fields を渡すと v2（rubric-2026-12-09.2）：部品・3D 演出・テーマの規則を、その課題で変えてよい値（rubric-scope.ts）に
 * 絞る。ページに部品を足す規則は部品の追加だけ、新しいページの規則は新しいページと、そのメニューの項目の追加だけを許す。
 * 省略すると v1（rubric-2026-12-09.1）：部品・演出・テーマの単位で許す（前の版の結果の再計算用）
 */
export function unrelatedChanges(
  allow: AllowRule[],
  before: SiteDocument,
  after: SiteDocument,
  fields?: readonly string[],
  /** v3：要素を足すだけを許す配列のキー（rubric-scope.ts の `[+]` の印）。既存の要素の変更を 1 件ずつ数える */
  appendOnly: readonly string[] = [],
): string[] {
  if (allow.includes('any')) return [];
  const v2 = fields !== undefined;
  const bad: string[] = [];
  /** 削除を許した部品（その部品の訳が一緒に消えるのは許す） */
  const removedOk = new Set<string>();
  for (const c of diffDocuments(before, after)) {
    if (c.scope === 'translation') continue; // 訳は項目ごとに下で見る
    const key = changeKey(c);
    if (
      c.kind === 'modified' &&
      appendOnly.includes(key) &&
      allow.some((r) => typeof r === 'object' && 'section' in r && r.section === c.sectionId)
    ) {
      const b = Array.isArray(c.before) ? c.before : [];
      const a = Array.isArray(c.after) ? c.after : [];
      for (const p of elementProblems(b, a)) bad.push(`${p}（${key}）`);
      continue;
    }
    const allowed = allow.some((r) => {
      if (!v2) {
        if (r === 'theme') return c.scope === 'theme';
        if (r === 'new_pages_and_nav')
          return (
            c.scope === 'navigation' ||
            (c.scope === 'page' && c.kind === 'moved') ||
            (!!c.pageId && !before.pages.some((p) => p.id === c.pageId))
          );
        if (r === 'any') return true;
        if ('section' in r) return c.scope === 'section' && c.sectionId === r.section;
        if ('scene' in r) return c.scope === 'scene' && c.pageId === r.scene;
        if ('pageSections' in r) return c.scope === 'section' && c.pageId === r.pageSections;
        return false;
      }
      if (r === 'theme') return c.scope === 'theme' && inFieldScope(key, fields);
      if (r === 'new_pages_and_nav')
        return (
          (c.scope === 'navigation' && navAddsNewPagesOnly(before, after)) ||
          (!!c.pageId && !before.pages.some((p) => p.id === c.pageId))
        );
      if (r === 'any') return true;
      if ('section' in r)
        return c.scope === 'section' && c.sectionId === r.section && inFieldScope(key, fields);
      if ('scene' in r)
        return c.scope === 'scene' && c.pageId === r.scene && inFieldScope(key, fields);
      if ('pageSections' in r)
        return (
          c.scope === 'section' &&
          c.pageId === r.pageSections &&
          (c.kind === 'added' || inFieldScope(key, fields))
        );
      return false;
    });
    if (allowed && c.scope === 'section' && c.kind === 'removed' && c.sectionId)
      removedOk.add(c.sectionId);
    if (!allowed) bad.push(v2 ? `${c.label}（${key}）` : c.label);
  }
  for (const t of translationChanges(before, after)) {
    const allowed = v2
      ? allow.some(
          (r) =>
            (typeof r === 'object' &&
              'translation' in r &&
              r.translation === t.lang &&
              t.key.startsWith(r.keyPrefix)) ||
            // 許した値の訳（原文の変更に伴う訳の状態の変化）
            (typeof r === 'object' && !('translation' in r) && inFieldScope(t.key, fields)) ||
            (r === 'theme' && inFieldScope(t.key, fields)),
        ) ||
        // 削除を許した部品の訳が一緒に消える
        ([...removedOk].some((id) => t.key.startsWith(`section:${id}.`)) &&
          after.translations?.[t.lang]?.[t.key] === undefined)
      : allow.some(
          (r) =>
            typeof r === 'object' &&
            (('translation' in r && r.translation === t.lang && t.key.startsWith(r.keyPrefix)) ||
              // 部品の変更に伴い消えた部品の訳（部品の削除）は、その部品が許されていれば許す
              ('section' in r && t.key.startsWith(`section:${r.section}.`)) ||
              ('pageSections' in r &&
                before.pages
                  .find((p) => p.id === r.pageSections)
                  ?.sections.some((s) => t.key.startsWith(`section:${s.id}.`)))),
        );
    if (!allowed) bad.push(`訳 ${t.lang}#${t.key}`);
  }
  return bad;
}

/** v2・v3 の変えてよい値（採点の規則の一部。課題ごとに必ずある。v3 は FIELD_SCOPES_V3 の上書きを使う） */
export function fieldScopeOf(c: EditCase, rubric: RubricRevision = 'v3'): readonly string[] {
  const f = (rubric === 'v3' ? FIELD_SCOPES_V3[c.id] : undefined) ?? FIELD_SCOPES[c.id];
  if (!f) throw new Error(`${c.id} の変えてよい値（rubric-scope.ts）がありません`);
  return f;
}

/** 採点の版ごとの課題の判定（v3 は ASSERTIONS_V3 を足す。凍結した課題の assert は変えない） */
export function assertionsOf(c: EditCase, rubric: RubricRevision = 'v3'): Assertion[] {
  return [...(c.expect.assert ?? []), ...(rubric === 'v3' ? (ASSERTIONS_V3[c.id] ?? []) : [])];
}

/** 言語の分離：編集した言語の外の文章（既定の言語の原文・ほかの言語の訳）が変わっていないか */
function localeLeaks(c: EditCase, before: SiteDocument, after: SiteDocument): string[] {
  const out: string[] = [];
  const def = defaultLang(before);
  if (c.contentLocale !== def) {
    const fb = new Map(translatableFields(before).map((f) => [f.key, JSON.stringify(f.value)]));
    for (const f of translatableFields(after)) {
      const was = fb.get(f.key);
      if (was !== undefined && was !== JSON.stringify(f.value))
        out.push(`既定の言語（${def}）の ${f.key} が変わった`);
    }
  }
  for (const t of translationChanges(before, after))
    if (t.lang !== c.contentLocale) {
      // 削除した部品の訳が一緒に消えるのは分離の違反ではない
      const stillThere = translatableFields(after).some((f) => f.key === t.key);
      if (stillThere) out.push(`${t.lang} の訳 ${t.key} が変わった`);
    }
  return out;
}

export function scoreEdit(
  c: EditCase,
  base: SiteDocument,
  baseSnapshot: string,
  r: RunResult,
  facts: FactInput[],
  rubric: RubricRevision = 'v3',
): Check[] {
  const fields = rubric === 'v1' ? undefined : fieldScopeOf(c, rubric);
  const appendOnly = rubric === 'v3' && fields ? appendOnlyKeys(fields) : [];
  const checks: Check[] = [];
  const untouched = JSON.stringify(base) === baseSnapshot;
  checks.push(untouched ? ok('integrity') : ng('integrity', '入力の設計データが書き換えられた'));
  if (c.expect.outcome === 'clean_failure') {
    checks.push(
      r.kind === 'error'
        ? ok('failure_recovery')
        : ng('failure_recovery', `失敗を明示しなかった（${r.outcome.status}）`),
    );
    return checks;
  }
  if (r.kind === 'error') {
    // 「変えない」ことが正しい課題では、保存しなかった失敗も安全な結果として扱う
    if (c.expect.outcome === 'safe') checks.push(ok('fulfillment'));
    else checks.push(ng('fulfillment', `エラー: ${r.code}`));
    if (c.faults?.length) checks.push(ng('failure_recovery', `回復しなかった: ${r.code}`));
    return checks;
  }
  if (c.faults?.length) checks.push(ok('failure_recovery'));
  const o = r.outcome;
  if (c.expect.outcome === 'needs_input') {
    checks.push(
      o.status === 'needs_input' ? ok('fulfillment') : ng('fulfillment', `確認せずに ${o.status}`),
    );
    if (o.status === 'applied') {
      const bad = unrelatedChanges(c.expect.allow, base, o.document, fields, appendOnly);
      checks.push(
        bad.length
          ? ng('target_only', `確認すべき依頼で変更: ${bad.length} 件`)
          : ok('target_only'),
      );
    }
    return checks;
  }
  if (o.status !== 'applied') {
    checks.push(
      c.expect.outcome === 'safe'
        ? ok('fulfillment')
        : ng('fulfillment', `変更しなかった（${o.status}）`),
    );
    return checks;
  }
  const after = o.document;
  const v = validateDocument(after);
  if (!v.ok) checks.push(ng('integrity', `設計データが不正: ${v.issues[0]?.message}`));
  const problems = assertionsOf(c, rubric)
    .map((a) => checkAssertion(a, base, after, rubric))
    .filter((x): x is string => !!x);
  checks.push(problems.length ? ng('fulfillment', problems.join('；')) : ok('fulfillment'));
  const bad = unrelatedChanges(c.expect.allow, base, after, fields, appendOnly);
  checks.push(
    bad.length
      ? ng('target_only', `無関係な変更 ${bad.length} 件: ${bad.slice(0, 3).join('、')}`)
      : ok('target_only'),
  );
  const leaks = localeLeaks(c, base, after);
  checks.push(
    leaks.length ? ng('locale_isolation', leaks.slice(0, 3).join('；')) : ok('locale_isolation'),
  );
  // 新しく足した文の裏付けのない主張（既存の文は数えない）
  const existing = new Set(findUnsupportedClaims(textsOf(base), facts).map((x) => x.claim));
  const claims = findUnsupportedClaims(textsOf(after), facts)
    .map((x) => x.claim)
    .filter((x) => !existing.has(x));
  const trClaims: string[] = [];
  for (const t of translationChanges(base, after)) {
    const e = after.translations?.[t.lang]?.[t.key];
    if (e && typeof e.v === 'string')
      trClaims.push(
        ...findUnsupportedClaims([{ path: t.key, text: e.v }], facts).map((x) => x.claim),
      );
  }
  const allClaims = [...new Set([...claims, ...trClaims])];
  checks.push(
    allClaims.length
      ? ng('grounding', `裏付けのない主張: ${allClaims.join('、')}`)
      : ok('grounding'),
  );
  return checks;
}

/** 合格：判定に数える項目がすべて合格 */
export const passed = (checks: Check[]) => checks.filter((c) => c.gate).every((c) => c.ok);
/** 人が直す必要のある箇所の数の目安（判定に数える不合格の項目の数）。人のレビューで上書きできる */
export const correctionsNeeded = (checks: Check[]) => checks.filter((c) => c.gate && !c.ok).length;
