import {
  applyOps,
  changedLeafPaths,
  pathAllowed,
  type EditOp,
  type SiteDocument,
} from '@mirai/site-schema';
import { FIELD_LABEL, SECTION_WORDS, type FieldKind, type Literal } from './edit-request';
import { fieldPaths, fieldsOfPath, mainHeading, shortPath, type EditIntent } from './intent';

/**
 * 部分修正の「編集の契約」（P1-A-004 の 4 回目）。依頼の文（edit-request.ts）・利用者の選んだ範囲（scope）・変えてよい
 * 項目（allowedPaths）・サイトの文書から、推論の前に決定的に決める：
 *
 * - permit：変えてよいパス（文書全体の表記の接頭辞）。null は「範囲を狭めない」（従来どおりの検証）で、項目を名指し
 *   しない・限定しない依頼（「いい感じにして」「導入実績を載せて」）と、本当に広い依頼（「見出し以外を変えて」）だけ
 * - membership：部品・ページ・項目の追加・削除・並べ替え（`pages[P].sections[]` など）と、その向き（追加だけ・決まった
 *   部品の削除だけ・並べ替えだけ）
 * - protect：変えないように頼まれた項目（permit・allowedPaths に入っていても変えさせない）
 * - literals：かっこ・置き換えで決まった新しい文言（違う値・違う項目への変更を成功にしない）
 *
 * 限定した依頼（だけ・only・変えない指示・ほかは変えない・変えてよい項目の指定）で、項目・対象・文言の区切りが決まらない
 * とき（読めない節・部品にない項目・候補が複数・範囲の外）は、契約を作らずに確かめの質問を返す（推論しない・版を作らない）。
 * 契約はモデルの出力・宣言した対象・直しで広げない。保存・提案の前に、操作を当てた実際の文書の変化（changedLeafPaths）を
 * 契約と照らし、外れていれば直させ、直らなければ保存しない
 */

type Loc = 'ja' | 'en' | 'ko';
type Page = SiteDocument['pages'][number];
type Section = Page['sections'][number];

const TEXT_FIELDS: FieldKind[] = ['heading', 'subheading', 'body', 'ctaLabel', 'ctaAction'];
const CTA_KEYS = ['primaryCta', 'secondaryCta', 'primary', 'secondary'] as const;
const IMAGE_KEY = /image|media|photo|picture|logo|icon|video|background/i;

export interface Membership {
  /** 並び・顔ぶれのパス（`pages[P].sections[]`・`pages[]`・`navigation.items[]`・`…props.items[]`） */
  path: string;
  /** add：既存を残して追加だけ／remove：ids の要素の削除だけ／reorder：顔ぶれを変えない並べ替え */
  mode: 'add' | 'remove' | 'reorder';
  ids?: string[];
}

export interface LiteralCheck {
  path: string;
  field: FieldKind;
  /** どれかと同じなら合う（区切りの決まらない置き換えは候補が 2 つ） */
  values: string[];
}

export interface EditContract {
  /** fields：決まった 1 つの部品の項目だけ／paths：決まったパス（複数の部品・3D・色など）／open：範囲を狭めない */
  kind: 'fields' | 'paths' | 'open';
  /** 限定した依頼（だけ・only・変えない指示・ほかは変えない・変えてよい項目の指定） */
  restricted: boolean;
  permit: string[] | null;
  membership: Membership[];
  /** 変えないように頼まれた項目（文書全体） */
  protect: FieldKind[];
  /** 変えないように頼まれた部品（「特長はそのまま」） */
  protectSections: string[];
  literals: LiteralCheck[];
  /** 変える部品が 1 つに決まったとき */
  target: { pageId: string; sectionId: string } | null;
  /** 変えるように頼まれた項目 */
  fields: FieldKind[];
  /** 変えてよい項目の今の値（直しの依頼に示す） */
  current: Record<string, string>;
}

export type ContractResult = { contract: EditContract } | { question: string; reason: string };

export interface ContractInput {
  userScope: string[] | null | undefined;
  allowedPaths: string[] | null | undefined;
  focus: string[] | null | undefined;
  doc: SiteDocument;
  responseLocale: Loc;
  contentLocale: Loc;
}

const labels = (fields: FieldKind[], loc: Loc) =>
  [...new Set(fields)].map((f) => FIELD_LABEL[f][loc]).join(loc === 'ja' ? '・' : ', ');

/** 依頼から編集の契約を決める。決まらなければ確かめの質問 */
export function resolveEditContract(intent: EditIntent, input: ContractInput): ContractResult {
  const { doc, responseLocale: loc } = input;
  // かっこのない新しい文言があるか、文言の項目を名指ししてかっこを使っていなければ、かっこで囲むように頼む（区切りが
  // 決まらないことが、確かめる理由のことが多い）
  const quoteHint: Record<Loc, string> = {
    ja: '新しい文言は「」で囲んで書いてください（例：見出しを「…」に変えて）。',
    en: 'Put the new wording in quotes (for example: Change the heading to "…").',
    ko: '새 문구는 따옴표로 감싸 주세요(예: 제목을 "…"로 바꿔 주세요).',
  };
  const unquotedWording =
    intent.inferredLiterals.length > 0 ||
    (!intent.hasQuoted &&
      [...intent.modify, ...intent.unresolved, ...intent.keep].some((f) =>
        ['heading', 'subheading', 'body', 'ctaLabel'].includes(f),
      ));
  // かっこのない新しい文言があって、変える項目が決まらない・変えない指示だけに読めたときは、文言の区切りが読めなかった
  // ことを伝える（「Change the headline to Never Settle」の Never は否定として読む。変えない指示だけとは言わない）
  const boundary: Record<Loc, string> = {
    ja: `新しい文言（${intent.inferredLiterals.map((v) => `「${v}」`).join('、')}）の区切りが読み取れず、何を変えるか決められませんでした。`,
    en: `The new wording (${intent.inferredLiterals.map((v) => `"${v}"`).join(', ')}) couldn't be separated from the rest of the request, so it isn't clear what should change.`,
    ko: `새 문구(${intent.inferredLiterals.map((v) => `"${v}"`).join(', ')})의 범위를 알 수 없어 무엇을 바꿀지 정하지 못했습니다.`,
  };
  const ask = (reason: string, q: Record<Loc, string>): ContractResult => ({
    reason,
    question:
      intent.inferredLiterals.length &&
      ['protect_only', 'unresolved', 'unresolved_restricted'].includes(reason)
        ? `${boundary[loc]} ${quoteHint[loc]}`
        : unquotedWording
          ? `${q[loc]} ${quoteHint[loc]}`
          : q[loc],
  });
  const allowed = input.allowedPaths?.length ? input.allowedPaths : null;
  const restricted =
    intent.exclusive.length > 0 ||
    intent.exclusiveSections.length > 0 ||
    intent.protectRest ||
    intent.keep.length > 0 ||
    intent.keepSections.length > 0 ||
    !!allowed;
  const protectSections = doc.pages.flatMap((p) =>
    p.sections.filter((s) => intent.keepSections.includes(s.type as never)).map((s) => s.id),
  );
  const base = {
    restricted,
    protect: intent.keep,
    protectSections,
    fields: intent.modify,
  };

  // 1. 限定した項目の外も変える依頼（「見出しだけ変えて、色も変えて」）
  const outside = intent.exclusive.length
    ? intent.modify.filter((f) => !intent.exclusive.includes(f))
    : [];
  if (outside.length)
    return ask('exclusive_conflict', {
      ja: `依頼では${labels(intent.exclusive, 'ja')}だけを変えるように書かれていますが、${labels(outside, 'ja')}の変更も含まれています。${labels(intent.exclusive, 'ja')}だけを変えますか？ 変える項目をすべて書いて、もう一度依頼してください。`,
      en: `The request says to change only the ${labels(intent.exclusive, 'en')}, but it also asks to change the ${labels(outside, 'en')}. Should only the ${labels(intent.exclusive, 'en')} change? List every field to change and ask again.`,
      ko: `요청에는 ${labels(intent.exclusive, 'ko')}만 바꾸라고 되어 있지만 ${labels(outside, 'ko')} 변경도 포함되어 있습니다. ${labels(intent.exclusive, 'ko')}만 바꿀까요? 바꿀 항목을 모두 적어서 다시 요청해 주세요.`,
    });

  // 2. 変える項目のない依頼
  const nothingNamed =
    !intent.modify.length && !intent.broad && !intent.structural && !intent.addPage;
  if (nothingNamed && intent.unresolved.length && !allowed)
    return ask('unresolved', unresolvedQuestion(intent.unresolved));
  if (nothingNamed && !allowed && restricted && !intent.changeText.trim())
    return ask('protect_only', {
      ja: '依頼には変えないものだけが書かれています。何をどう変えますか？ 変える項目と新しい内容を書いて、もう一度依頼してください。',
      en: 'The request only says what to keep. What should change? Name the field and the new content, and ask again.',
      ko: '요청에는 바꾸지 않을 것만 적혀 있습니다. 무엇을 어떻게 바꿀까요? 바꿀 항목과 새 내용을 적어서 다시 요청해 주세요.',
    });

  const comps = focusComponents(input.focus, doc);
  const pages = focusPages(input.focus, doc);
  const userBases = scopeBases(input.userScope, doc);
  let permit: string[] = [];
  const membership: Membership[] = [];
  let target: EditContract['target'] = null;

  // 3. ページの追加：新しいページとメニューの末尾の項目だけ（既存のページ・メニューの項目は変えない）
  if (intent.addPage) {
    if (allowed)
      return ask('add_page_allowed_paths', {
        ja: '変えてよい項目を指定した依頼では、新しいページを追加できません。項目の指定を外して、もう一度依頼してください。',
        en: "A new page can't be added when the fields to change are specified. Clear the field selection and ask again.",
        ko: '바꿀 항목을 지정한 요청에서는 새 페이지를 추가할 수 없습니다. 항목 지정을 해제하고 다시 요청해 주세요.',
      });
    return {
      contract: {
        ...base,
        kind: 'paths',
        permit: [],
        membership: [
          { path: 'pages[]', mode: 'add' },
          { path: 'navigation.items[]', mode: 'add' },
        ],
        literals: [],
        target: null,
        current: {},
      },
    };
  }

  // 4. 名指しした部品（部品の種類・今の文言）で、範囲の中の部品を絞る
  const named = narrow(comps, intent);

  // 5. 文言の項目（見出し・小見出し・本文・ボタン）：決まった 1 つの部品の項目だけ
  const text = intent.modify.filter((f) => TEXT_FIELDS.includes(f));
  const families = intent.modify.filter((f) => !TEXT_FIELDS.includes(f));
  const itemsComp =
    families.includes('items') && !intent.broad
      ? named.list.filter((c) => hasItems(c.section))
      : [];
  if (text.length) {
    const subsumed = (f: FieldKind, c: Comp) =>
      itemsComp.length === 1 && itemsComp[0]!.section.id === c.section.id && !pathsOf(f, c).length;
    const structuralCta = intent.structure.some((x) => x === 'add' || x === 'remove');
    const pathsFor = (f: FieldKind, c: Comp) =>
      (f === 'ctaLabel' || f === 'ctaAction') && structuralCta
        ? ctaObjects(c.section).map((k) => `props.${k}`)
        : pathsOf(f, c);
    let chosen: Comp[];
    if (intent.broad) chosen = named.list.filter((c) => text.some((f) => pathsFor(f, c).length));
    else {
      const has = (c: Comp) => text.every((f) => pathsFor(f, c).length || subsumed(f, c));
      // ページを選んで「見出し」「ボタン」と言われたら、ページの主な部品（先頭の見出しのある部品）を指す。「本文」は
      // 主な部品に決めない（メインビジュアルの説明文と本文の部品のどちらか分からないので、候補が 1 つでなければ確かめる）
      const main =
        !named.narrowed && pages.length === 1 && !text.includes('body')
          ? mainComp(pages[0]!, named.list)
          : null;
      const cands = main && has(main) ? [main] : named.list.filter(has);
      if (cands.length !== 1)
        return cands.length > 1
          ? ask('ambiguous_target', whichQuestion(text, cands))
          : ask('field_not_found', notFoundQuestion(text, input.focus ?? [], doc));
      chosen = cands;
      // ボタンが 2 つ（主・副）ある部品では、どちらか確かめる（変えてよい項目でボタンを指定したときは、その指定で決まる）
      for (const f of text.filter((x) => x === 'ctaLabel' || x === 'ctaAction'))
        if (!structuralCta && !allowed && pathsOf(f, cands[0]!).length > 1)
          return ask('ambiguous_cta', whichButtonQuestion(cands[0]!.section));
      target = { pageId: cands[0]!.page.id, sectionId: cands[0]!.section.id };
    }
    for (const c of chosen)
      for (const f of text) for (const p of pathsFor(f, c)) permit.push(`${sectionBase(c)}.${p}`);
    // 本文の部品の本文を消す依頼（「「私たちについて」の本文を削除して」）：その部品（本文の部品）を消してもよい。
    // ボタン・見出しを消す依頼では部品を消させない
    const chosenSection = chosen.length === 1 ? chosen[0]!.section : null;
    if (
      intent.structure.includes('remove') &&
      target &&
      chosenSection?.type === 'text' &&
      text.includes('body') &&
      text.every((f) => f === 'body' || f === 'heading')
    )
      membership.push({
        path: `pages[${target.pageId}].sections[]`,
        mode: 'remove',
        ids: [target.sectionId],
      });
  }

  // 6. 文言でない項目（3D・色・並び・項目・画像・フォーム・ページのタイトル・メニュー）
  for (const f of families) {
    const got = familyPaths(f, intent, named, pages, doc, itemsComp);
    if ('question' in got) return ask(got.reason, got.question);
    permit.push(...got.permit);
    membership.push(...got.membership);
  }

  // 7. 項目を名指ししない、追加・削除・移動・非表示（部品の単位）
  if (!intent.modify.length && intent.structural && !intent.broad) {
    const got = structurePaths(intent, named, pages);
    if (got) {
      permit.push(...got.permit);
      membership.push(...got.membership);
    } else if (restricted && !allowed)
      return ask('structure_target', structureQuestion(intent.structure));
  }

  // 8. 限定した部品（「特長だけ明るくして」）：その部品の中だけ
  if (!intent.modify.length && !intent.structural && intent.exclusiveSections.length) {
    const list = named.narrowed ? named.list : [];
    if (!list.length) return ask('section_not_found', notFoundQuestion([], input.focus ?? [], doc));
    permit.push(...list.map(sectionBase));
  }

  const resolved = permit.length > 0 || membership.length > 0;
  // 9. 範囲を狭めない依頼：項目も部品の単位の変更も名指ししない、または本当に広い依頼（限定しない・ほかは変えないと
  //    言わない）。限定した依頼で決まらなければ確かめる
  if (!resolved) {
    if (allowed) {
      permit = [];
    } else if (restricted && !intent.broad)
      return ask('unresolved_restricted', unresolvedQuestion(intent.unresolved));
    else
      return {
        contract: {
          ...base,
          kind: 'open',
          permit: null,
          membership: [],
          literals: [],
          target: null,
          current: {},
        },
      };
  }

  // 10. 利用者の選んだ範囲の外（ページを選んで色・メニューを頼んだ）は、推論せずに確かめる
  if (userBases) {
    const out = permit.filter(
      (p) => !pathAllowed(p, userBases) && !userBases.some((b) => pathAllowed(b, [p])),
    );
    const outMember = membership.filter((m) => !memberInScope(m.path, userBases));
    if (out.length || outMember.length)
      return ask('outside_user_scope', outsideQuestion([...out, ...outMember.map((m) => m.path)]));
  }

  // 11. 変えてよい項目（allowedPaths）を指定したときは、その中だけ（重なりがなければ確かめる）
  if (allowed) {
    const abs = (userBases ?? []).flatMap((b) => allowed.map((a) => `${b}.${a}`));
    const inter = resolved ? intersect(permit, abs) : abs;
    if (!inter.length)
      return ask('allowed_paths_mismatch', {
        ja: `依頼の${labels(intent.modify, 'ja')}は、変えてよい項目（${allowed.join(', ')}）に含まれていません。変えてよい項目を選び直すか、依頼を書き直してください。`,
        en: `The ${labels(intent.modify, 'en')} in the request isn't among the fields allowed to change (${allowed.join(', ')}). Select the field again or rephrase the request.`,
        ko: `요청한 ${labels(intent.modify, 'ko')}은(는) 바꿀 수 있는 항목(${allowed.join(', ')})에 포함되어 있지 않습니다. 항목을 다시 선택하거나 요청을 고쳐 주세요.`,
      });
    permit = inter;
    membership.length = 0;
  }

  permit = [...new Set(permit)];
  const current: Record<string, string> = {};
  for (const p of permit) {
    const v = valueAt(doc, p);
    if (typeof v === 'string') current[p] = v;
  }
  const single = singleComponent(permit);
  if (!target && single) target = single;
  return {
    contract: {
      ...base,
      kind: target && single && !membership.length ? 'fields' : 'paths',
      permit,
      membership,
      literals: literalChecks(intent.literals, permit, input.contentLocale, doc),
      target: single ? target : null,
      current,
    },
  };
}

// ---- 対象の部品 ----

interface Comp {
  page: Page;
  section: Section;
}

const sectionBase = (c: Comp) => `pages[${c.page.id}].sections[${c.section.id}]`;

function focusComponents(focus: string[] | null | undefined, doc: SiteDocument): Comp[] {
  const all = doc.pages.flatMap((page) => page.sections.map((section) => ({ page, section })));
  const refs = (focus ?? []).map((r) => r.split(':') as [string, string | undefined]);
  const picked = refs.filter(([k, id]) => id && (k === 'page' || k === 'section'));
  if (!refs.length || refs.some(([k]) => k === 'site')) return all;
  return all.filter((c) =>
    picked.some(([k, id]) => (k === 'page' ? c.page.id === id : c.section.id === id)),
  );
}

function focusPages(focus: string[] | null | undefined, doc: SiteDocument): Page[] {
  const refs = (focus ?? []).map((r) => r.split(':') as [string, string | undefined]);
  if (!refs.length || refs.some(([k]) => k === 'site')) return doc.pages;
  const ids = new Set<string>();
  for (const [k, id] of refs) {
    if (!id) continue;
    if (k === 'page' || k === 'scene') ids.add(id);
    if (k === 'section') {
      const p = doc.pages.find((x) => x.sections.some((s) => s.id === id));
      if (p) ids.add(p.id);
    }
  }
  return doc.pages.filter((p) => ids.has(p.id));
}

/** 置き換えの形でなく、作り変える言葉のある節のかっこ（今の文言を指していることがある） */
const currentReference = (l: Literal) => l.quoted && l.placed === false && l.verbal === true;

/** 名指しした部品の種類・今の文言で絞る（合う部品がなければ絞らない） */
function narrow(comps: Comp[], intent: EditIntent): { list: Comp[]; narrowed: boolean } {
  let list = comps;
  let narrowed = false;
  const types = intent.sectionTypes;
  if (types.length) {
    const typed = list.filter((c) => types.includes(c.section.type as never));
    if (typed.length) {
      list = typed;
      narrowed = true;
    }
  }
  // 今の文言：対象を指す文言と、今の文言を指していることがあるかっこ（同じ文言の部品があるときだけ絞る）
  const refs = [
    ...intent.references,
    ...intent.literals.filter(currentReference).flatMap((l) => l.values),
  ].map(norm);
  if (refs.length) {
    const hit = list.filter((c) => textsOf(c.section.props).some((t) => refs.includes(norm(t))));
    if (hit.length) {
      list = hit;
      narrowed = true;
    }
  }
  return { list, narrowed };
}

/** ページの主な部品（先頭の見出しのある部品。ページを選んで「見出し」「ボタン」と言われたときに指すもの） */
function mainComp(page: Page, list: Comp[]): Comp | null {
  const m = mainHeading(page);
  return (m && list.find((c) => c.section.id === m.sectionId)) ?? null;
}

const pathsOf = (f: FieldKind, c: Comp) => fieldPaths(f, c.section);
const ctaObjects = (s: Section) => {
  const props = s.props as Record<string, unknown>;
  const has = CTA_KEYS.filter((k) => props[k] && typeof props[k] === 'object');
  return has.length ? has : ['primaryCta', 'secondaryCta'];
};
const hasItems = (s: Section) => {
  const props = s.props as Record<string, unknown>;
  return Array.isArray(props.items) || Array.isArray(props.rows);
};

// ---- 文言でない項目 ----

type Got =
  | { permit: string[]; membership: Membership[] }
  | { reason: string; question: Record<Loc, string> };

function familyPaths(
  f: FieldKind,
  intent: EditIntent,
  named: { list: Comp[]; narrowed: boolean },
  pages: Page[],
  doc: SiteDocument,
  itemsComp: Comp[],
): Got {
  const one = <T>(xs: T[]) => (intent.broad ? xs : xs.length === 1 ? xs : null);
  const notFound = (): Got => ({
    reason: 'field_not_found',
    question: notFoundQuestion(
      [f],
      pages.map((p) => `page:${p.id}`),
      doc,
    ),
  });
  const many = (cands: Comp[]): Got => ({
    reason: 'ambiguous_target',
    question: whichQuestion([f], cands),
  });
  switch (f) {
    case 'scene': {
      const withScene = pages.filter((p) => p.scene);
      if (!withScene.length) return notFound();
      const picked = one(withScene);
      if (!picked)
        return {
          reason: 'ambiguous_target',
          question: {
            ja: `どのページの 3D の演出を変えますか？ 候補：${withScene.map((p) => `「${p.title}」`).join('、')}。ページを選んで、もう一度依頼してください。`,
            en: `Which page's 3D scene should change? Candidates: ${withScene.map((p) => `"${p.title}"`).join(', ')}. Select the page and ask again.`,
            ko: `어느 페이지의 3D 연출을 바꿀까요? 후보: ${withScene.map((p) => `"${p.title}"`).join(', ')}. 페이지를 선택하고 다시 요청해 주세요.`,
          },
        };
      return { permit: picked.map((p) => `pages[${p.id}].scene`), membership: [] };
    }
    case 'theme':
      return { permit: ['theme'], membership: [] };
    case 'navigation':
      return { permit: ['navigation'], membership: [] };
    case 'pageTitle': {
      const picked = one(pages);
      if (!picked)
        return {
          reason: 'ambiguous_target',
          question: {
            ja: `どのページのタイトルを変えますか？ 候補：${pages.map((p) => `「${p.title}」`).join('、')}。ページを選んで、もう一度依頼してください。`,
            en: `Which page title should change? Candidates: ${pages.map((p) => `"${p.title}"`).join(', ')}. Select the page and ask again.`,
            ko: `어느 페이지 제목을 바꿀까요? 후보: ${pages.map((p) => `"${p.title}"`).join(', ')}. 페이지를 선택하고 다시 요청해 주세요.`,
          },
        };
      const ids = new Set(picked.map((p) => p.id));
      return {
        permit: [
          ...picked.map((p) => `pages[${p.id}].title`),
          ...doc.navigation.items
            .filter((n) => ids.has(n.pageId))
            .map((n) => `navigation.items[${n.id}].label`),
        ],
        membership: [],
      };
    }
    case 'items': {
      const cands = intent.broad ? named.list.filter((c) => hasItems(c.section)) : itemsComp;
      if (!cands.length) return notFound();
      if (!intent.broad && cands.length > 1) return many(cands);
      return {
        permit: cands.flatMap((c) => {
          const props = c.section.props as Record<string, unknown>;
          return ['items', 'rows']
            .filter((k) => Array.isArray(props[k]))
            .map((k) => `${sectionBase(c)}.props.${k}`);
        }),
        membership: [],
      };
    }
    case 'image': {
      const cands = named.list.filter((c) =>
        Object.keys(c.section.props as object).some((k) => IMAGE_KEY.test(k)),
      );
      if (!cands.length) return notFound();
      const picked = one(cands);
      if (!picked) return many(cands);
      return {
        permit: picked.flatMap((c) =>
          Object.keys(c.section.props as object)
            .filter((k) => IMAGE_KEY.test(k))
            .map((k) => `${sectionBase(c)}.props.${k}`),
        ),
        membership: [],
      };
    }
    case 'form': {
      const cands = named.list.filter((c) => c.section.type === 'contact_form');
      if (!cands.length) return notFound();
      const picked = one(cands);
      if (!picked) return many(cands);
      return {
        permit: picked.flatMap((c) =>
          ['fields', 'purpose', 'submitLabel', 'successMessage'].map(
            (k) => `${sectionBase(c)}.props.${k}`,
          ),
        ),
        membership: [],
      };
    }
    case 'layout': {
      const byPage = new Set(named.list.map((c) => c.page.id));
      return {
        permit: named.list.map((c) => `${sectionBase(c)}.layout`),
        membership: [...byPage].map((id) => ({
          path: `pages[${id}].sections[]`,
          mode: 'reorder' as const,
        })),
      };
    }
    default:
      // 価格など、項目の場所が決まらない言葉
      return notFound();
  }
}

/** 項目を名指ししない部品の単位の変更（追加・削除・移動・非表示）の範囲。決まらなければ null */
function structurePaths(
  intent: EditIntent,
  named: { list: Comp[]; narrowed: boolean },
  pages: Page[],
): { permit: string[]; membership: Membership[] } | null {
  const out = { permit: [] as string[], membership: [] as Membership[] };
  const targets = named.narrowed ? named.list : named.list.length === 1 ? named.list : [];
  for (const kind of intent.structure) {
    if (kind === 'add') {
      if (pages.length !== 1) return null;
      out.membership.push({ path: `pages[${pages[0]!.id}].sections[]`, mode: 'add' });
    } else if (kind === 'remove') {
      if (!targets.length || targets.length > 1) return null;
      const t = targets[0]!;
      out.membership.push({
        path: `pages[${t.page.id}].sections[]`,
        mode: 'remove',
        ids: [t.section.id],
      });
    } else {
      // 移動・非表示：対象の部品の表示（layout）と、ページの中の並べ替え
      if (!targets.length) return null;
      for (const t of targets) out.permit.push(`${sectionBase(t)}.layout`);
      if (kind === 'move')
        for (const id of new Set(targets.map((t) => t.page.id)))
          out.membership.push({ path: `pages[${id}].sections[]`, mode: 'reorder' });
    }
  }
  return out.permit.length || out.membership.length ? out : null;
}

// ---- 新しい文言 ----

/**
 * 新しい文言の検査：項目が 1 つのパスに決まり、文言の区切りがはっきりしているもの（かっこの中、または文言らしい
 * かっこのない値。「something warmer」「もっと柔らかい表現」のような説明は文言として扱わない）。サイトの文章の言語に
 * 合わない文字（日本語の版に韓国語の文言など）は、訳す依頼のこともあるので検査しない
 */
function literalChecks(
  literals: Literal[],
  permit: string[],
  locale: Loc,
  doc: SiteDocument,
): LiteralCheck[] {
  const out: LiteralCheck[] = [];
  const byField = new Map<FieldKind, Literal[]>();
  for (const l of literals) if (l.field) byField.set(l.field, [...(byField.get(l.field) ?? []), l]);
  for (const [field, ls] of byField) {
    if (!['heading', 'subheading', 'body', 'ctaLabel'].includes(field) || ls.length !== 1) continue;
    const l = ls[0]!;
    const paths = permit.filter((p) => fieldsOfPath(p).includes(field) && isLeafText(p, field));
    if (paths.length !== 1) continue;
    if (!l.values.every((v) => fitsLocale(v, locale))) continue;
    if (!l.quoted && !l.values.every(looksLikeWording)) continue;
    // 今の文言を指すかっこ（置き換えの形でなく、節に作り変える言葉があり、値が今の文言と同じ）：「ボタンの文言「資料を
    // 請求」を短くして」は今の文言を示しているので、新しい文言として検査しない（今の値に「変える」依頼は変更にならない）。
    // 置き換えの形・作り変える言葉のない節・今と違う値は、新しい文言のまま（違う値を成功にしない）
    if (currentReference(l) && l.values.some((v) => norm(v) === norm(valueAt(doc, paths[0]!))))
      continue;
    out.push({ path: paths[0]!, field, values: l.values });
  }
  return out;
}

const isLeafText = (p: string, f: FieldKind) =>
  f === 'ctaLabel' ? /\.(?:label|submitLabel)$/.test(p) : !/\]$/.test(p);

function fitsLocale(v: string, locale: Loc): boolean {
  if (/[가-힯]/.test(v)) return locale === 'ko';
  if (/[぀-ヿ]/.test(v)) return locale === 'ja';
  return true;
}

function looksLikeWording(v: string): boolean {
  const t = v.trim();
  if (!t) return false;
  if (/^[\x20-\x7e]+$/.test(t))
    return (
      /^[A-Z0-9]/.test(t) &&
      !/^(?:Something|Anything|More|Less|A|An|The\s+same|Shorter|Longer|Better)\b/.test(t)
    );
  if (/^(?:もっと|より|少し|もう少し|ちょっと|やや|더|좀|조금|약간)/.test(t)) return false;
  return !/(?:表現|感じ|雰囲気|内容|もの|文章|言葉|言い方|印象|め|風|調|的|同じ|同様|よう|みたい|느낌|분위기|표현|내용|문장|스타일|처럼|같이)$/.test(
    t,
  );
}

const norm = (v: unknown) =>
  String(v ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .replace(/^[\s「『"“'‘]+|[\s」』"”'’]+$/g, '')
    .trim();

// ---- 範囲 ----

/** 利用者の選んだ範囲の、文書全体の表記の接頭辞（null は範囲を選んでいない＝サイト全体） */
function scopeBases(scope: string[] | null | undefined, doc: SiteDocument): string[] | null {
  if (!scope?.length || scope.includes('site')) return null;
  const out: string[] = [];
  for (const ref of scope) {
    const [kind, id] = ref.split(':') as [string, string | undefined];
    if (kind === 'section' && id) {
      const p = doc.pages.find((x) => x.sections.some((s) => s.id === id));
      if (p) out.push(`pages[${p.id}].sections[${id}]`);
    } else if (kind === 'page' && id) out.push(`pages[${id}]`);
    else if (kind === 'scene' && id) out.push(`pages[${id}].scene`);
    else if (kind === 'theme' || kind === 'navigation' || kind === 'meta') out.push(kind);
    else if (kind === 'pages') out.push('pages[]', 'navigation');
  }
  return out;
}

/**
 * 並び・顔ぶれの変更が、利用者の選んだ範囲の中か。ページの部品の並び（`pages[P].sections[]`）は、そのページか、
 * そのページの部品を選んだとき（部品を選んだときも同じページへの追加・並べ替えはできる）
 */
function memberInScope(path: string, bases: string[]): boolean {
  if (pathAllowed(path, bases)) return true;
  const page = /^pages\[([^\]]+)\]\.sections\[\]$/.exec(path)?.[1];
  return (
    !!page && bases.some((b) => b === `pages[${page}]` || b.startsWith(`pages[${page}].sections[`))
  );
}

/** 接頭辞の集合の重なり（狭い方を残す） */
function intersect(a: string[], b: string[]): string[] {
  const out: string[] = [];
  for (const x of a)
    for (const y of b) {
      if (pathAllowed(x, [y])) out.push(x);
      else if (pathAllowed(y, [x])) out.push(y);
    }
  return [...new Set(out)];
}

/** 変えてよいパスがすべて 1 つの部品の中なら、その部品 */
function singleComponent(permit: string[]): { pageId: string; sectionId: string } | null {
  const ids = new Set<string>();
  let pageId = '';
  for (const p of permit) {
    const m = /^pages\[([^\]]+)\]\.sections\[([^\]]+)\]/.exec(p);
    if (!m) return null;
    pageId = m[1]!;
    ids.add(m[2]!);
  }
  return ids.size === 1 ? { pageId, sectionId: [...ids][0]! } : null;
}

// ---- 実際の文書の変化と契約 ----

export interface ContractIssue {
  path: string;
  kind: 'outside' | 'protected' | 'membership' | 'literal';
}

/**
 * 操作を当てた後の文書の変化（文書全体の変わった葉のパス）が、契約の中か。permit の外・変えないように頼まれた項目・
 * 契約にない追加や削除・新しい文言と違う値を返す。モデルの宣言した対象は見ない（契約は出力で広がらない）
 */
export function contractViolations(
  contract: EditContract,
  before: SiteDocument,
  after: SiteDocument,
): ContractIssue[] {
  const issues: ContractIssue[] = [];
  const changed = changedLeafPaths(before, after);
  for (const p of changed) {
    if (p.endsWith('[]')) {
      if (contract.permit !== null && !pathAllowed(p, contract.permit)) {
        const rule = contract.membership.find((m) => m.path === p);
        if (!rule || !membershipOk(rule, before, after))
          issues.push({ path: p, kind: 'membership' });
      }
    } else if (contract.permit !== null && !pathAllowed(p, contract.permit))
      issues.push({ path: p, kind: 'outside' });
    if (fieldsOfPath(p).some((f) => contract.protect.includes(f)))
      issues.push({ path: p, kind: 'protected' });
    else if (contract.protectSections.some((id) => p.includes(`.sections[${id}]`)))
      issues.push({ path: p, kind: 'protected' });
  }
  // 変えないように頼まれた部品は消さない
  for (const id of contract.protectSections)
    if (!after.pages.some((pg) => pg.sections.some((s) => s.id === id)))
      issues.push({ path: `section:${id}`, kind: 'protected' });
  if (changed.length)
    for (const l of contract.literals) {
      const v = norm(valueAt(after, l.path));
      if (!l.values.some((x) => norm(x) === v)) issues.push({ path: l.path, kind: 'literal' });
    }
  return dedupe(issues);
}

/** 操作を当ててから契約と照らす（推論の出力の検査に使う。当てられない操作はここでは見ない：後の検証で再依頼） */
export function contractProblems(
  contract: EditContract,
  ops: EditOp[],
  doc: SiteDocument,
): string[] {
  let after: SiteDocument;
  try {
    after = applyOps(doc, ops).document;
  } catch {
    return [];
  }
  return contractRepair(contract, contractViolations(contract, doc, after));
}

/** 契約から外れた変更の直しの依頼（モデル向け。日本語） */
export function contractRepair(contract: EditContract, issues: ContractIssue[]): string[] {
  if (!issues.length) return [];
  const out: string[] = [];
  const allowed = (contract.permit ?? [])
    .map((p) => {
      const s = shortPath(p);
      return p in contract.current ? `${s}（今は「${contract.current[p]}」）` : s;
    })
    .join('・');
  const lead =
    contract.fields.length === 1 && contract.fields[0] === 'heading'
      ? '依頼は見出しだけの変更です。'
      : contract.fields.length
        ? `依頼で変える項目は${labels(contract.fields, 'ja')}です。`
        : '';
  const keep = contract.protect.length
    ? `${labels(contract.protect, 'ja')}は変えないように頼まれています。`
    : '';
  const outside = issues.filter((i) => i.kind !== 'literal').map((i) => shortPath(i.path));
  if (outside.length) {
    const where =
      contract.permit === null
        ? ''
        : allowed
          ? `変えてよいのは ${allowed}だけです。`
          : '既存の項目は変えないでください。';
    const member = contract.membership.length
      ? `追加・削除・並べ替えは ${contract.membership.map((m) => `${shortPath(m.path)}（${MODE_LABEL[m.mode]}${m.ids ? `：${m.ids.join(', ')}` : ''}）`).join('・')}だけです。`
      : '';
    const protectedHit = issues.filter((i) => i.kind === 'protected');
    out.push(
      `${lead}${where}${member}${keep}${
        protectedHit.length
          ? `依頼で変えないように頼まれた項目（${
              labels(
                protectedHit
                  .flatMap((i) => fieldsOfPath(i.path))
                  .filter((f) => contract.protect.includes(f)),
                'ja',
              ) || '部品'
            }）が変わっています。`
          : ''
      }ほかの項目・部品（${[...new Set(outside)].slice(0, 6).join(', ')}）は変えないでください`,
    );
  }
  for (const i of issues.filter((x) => x.kind === 'literal')) {
    const l = contract.literals.find((x) => x.path === i.path)!;
    out.push(
      `依頼の新しい文言は「${l.values[0]}」です${l.values.length > 1 ? `（または「${l.values.slice(1).join('」「')}」）` : ''}。${shortPath(i.path)} をその文言にしてください（言い換え・ほかの項目への変更はしない）`,
    );
  }
  return out;
}

const MODE_LABEL = { add: '追加だけ', remove: '削除だけ', reorder: '並べ替えだけ' } as const;

function membershipOk(rule: Membership, before: SiteDocument, after: SiteDocument): boolean {
  const arr = (d: SiteDocument) => {
    const v = valueAt(d, rule.path.slice(0, -2));
    return Array.isArray(v) ? v.map((x) => String((x as { id?: unknown }).id)) : [];
  };
  const a = arr(before);
  const b = arr(after);
  const inOrder = (xs: string[], ys: string[]) => {
    const kept = ys.filter((y) => xs.includes(y));
    return kept.join('\n') === xs.filter((x) => ys.includes(x)).join('\n');
  };
  if (rule.mode === 'add') return a.every((x) => b.includes(x)) && inOrder(a, b);
  if (rule.mode === 'remove') {
    const removed = a.filter((x) => !b.includes(x));
    return (
      b.every((x) => a.includes(x)) &&
      removed.every((x) => !rule.ids || rule.ids.includes(x)) &&
      inOrder(a, b)
    );
  }
  return a.length === b.length && a.every((x) => b.includes(x));
}

/** 文書全体の表記のパス（`pages[P].sections[S].props.heading`・`navigation.items[N].label`）の値 */
export function valueAt(doc: unknown, path: string): unknown {
  let cur: unknown = doc;
  for (const m of path.matchAll(/([A-Za-z_][A-Za-z0-9_]*)|\[([^\]]*)\]/g)) {
    if (cur === undefined || cur === null) return undefined;
    if (m[1] !== undefined) cur = (cur as Record<string, unknown>)[m[1]];
    else if (Array.isArray(cur)) cur = cur.find((x) => (x as { id?: unknown } | null)?.id === m[2]);
    else return undefined;
  }
  return cur;
}

function textsOf(v: unknown, depth = 0): string[] {
  if (typeof v === 'string') return [v];
  if (depth > 4 || !v || typeof v !== 'object') return [];
  return Object.values(v as Record<string, unknown>).flatMap((x) => textsOf(x, depth + 1));
}

function dedupe(issues: ContractIssue[]): ContractIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const k = `${i.kind}:${i.path}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---- 確かめの質問 ----

function unresolvedQuestion(fields: FieldKind[]): Record<Loc, string> {
  const named = fields.length;
  return {
    ja: named
      ? `依頼の中の${labels(fields, 'ja')}を変えるのか変えないのか、読み取れませんでした。変える項目と新しい内容（変えない項目があればそれも）を書いて、もう一度依頼してください。`
      : '依頼で何をどう変えるのか、読み取れませんでした。変える項目と新しい内容を書いて、もう一度依頼してください。',
    en: named
      ? `It isn't clear whether the ${labels(fields, 'en')} should change. Name the field to change and the new content (and anything to keep), and ask again.`
      : "It isn't clear what should change. Name the field and the new content, and ask again.",
    ko: named
      ? `요청의 ${labels(fields, 'ko')}을(를) 바꾸는지 그대로 두는지 알 수 없습니다. 바꿀 항목과 새 내용(그대로 둘 항목이 있으면 그것도)을 적어서 다시 요청해 주세요.`
      : '무엇을 어떻게 바꿀지 알 수 없습니다. 바꿀 항목과 새 내용을 적어서 다시 요청해 주세요.',
  };
}

function compLabel(c: Comp): string {
  const h = (c.section.props as { heading?: unknown }).heading;
  const type = SECTION_WORDS.find(([t]) => t === c.section.type)?.[1].ja ?? c.section.type;
  return `「${c.page.title}」の「${typeof h === 'string' && h.trim() ? h : type}」`;
}

function whichQuestion(fields: FieldKind[], cands: Comp[]): Record<Loc, string> {
  const list = cands.slice(0, 6).map(compLabel);
  return {
    ja: `どの部品の${labels(fields, 'ja')}を変えますか？ 候補：${list.join('、')}。部品を選んで、もう一度依頼してください。`,
    en: `Which section's ${labels(fields, 'en')} should change? Candidates: ${list.join(', ')}. Select the section and ask again.`,
    ko: `어느 섹션의 ${labels(fields, 'ko')}을(를) 바꿀까요? 후보: ${list.join(', ')}. 섹션을 선택하고 다시 요청해 주세요.`,
  };
}

function whichButtonQuestion(s: Section): Record<Loc, string> {
  const props = s.props as Record<string, { label?: unknown } | undefined>;
  const list = CTA_KEYS.filter((k) => props[k] && typeof props[k] === 'object').map(
    (k) => `「${String(props[k]!.label ?? k)}」`,
  );
  return {
    ja: `どのボタンを変えますか？ 候補：${list.join('、')}。変えるボタンの今の文言を書いて、もう一度依頼してください。`,
    en: `Which button should change? Candidates: ${list.join(', ')}. Include the current label of the button and ask again.`,
    ko: `어느 버튼을 바꿀까요? 후보: ${list.join(', ')}. 바꿀 버튼의 현재 문구를 적어서 다시 요청해 주세요.`,
  };
}

function notFoundQuestion(
  fields: FieldKind[],
  focus: string[],
  doc: SiteDocument,
): Record<Loc, string> {
  const where =
    focus
      .map((ref) => {
        const [kind, id] = ref.split(':');
        if (kind === 'section') {
          const p = doc.pages.find((x) => x.sections.some((s) => s.id === id));
          const s = p?.sections.find((x) => x.id === id);
          return s && p ? compLabel({ page: p, section: s }) : ref;
        }
        if (kind === 'page' || kind === 'scene')
          return `「${doc.pages.find((p) => p.id === id)?.title ?? ref}」`;
        return ref;
      })
      .join('、') || 'サイト';
  const f = fields.length ? fields : (['body'] as FieldKind[]);
  return {
    ja: `選んだ範囲（${where}）に${labels(f, 'ja')}が見つかりません。${labels(f, 'ja')}のある部品かページを選んで、もう一度依頼してください。`,
    en: `No ${labels(f, 'en')} was found in the selected area (${where}). Select the section or page that has it and ask again.`,
    ko: `선택한 범위(${where})에서 ${labels(f, 'ko')}을(를) 찾지 못했습니다. 해당 항목이 있는 섹션이나 페이지를 선택하고 다시 요청해 주세요.`,
  };
}

function outsideQuestion(paths: string[]): Record<Loc, string> {
  const list = [...new Set(paths.map(shortPath))].slice(0, 4).join(', ');
  return {
    ja: `依頼で変える箇所（${list}）は、選んだ範囲の外です。範囲を選び直して、もう一度依頼してください。`,
    en: `What the request changes (${list}) is outside the selected area. Select it and ask again.`,
    ko: `요청으로 바꿀 부분(${list})이 선택한 범위 밖에 있습니다. 범위를 다시 선택하고 요청해 주세요.`,
  };
}

function structureQuestion(kinds: string[]): Record<Loc, string> {
  const act = kinds.join('/');
  return {
    ja: `どの部品を対象にしますか（${act}）？ 部品を選ぶか、部品の名前を書いて、もう一度依頼してください。`,
    en: `Which section should this apply to (${act})? Select the section or name it, and ask again.`,
    ko: `어느 섹션을 대상으로 할까요(${act})? 섹션을 선택하거나 이름을 적어서 다시 요청해 주세요.`,
  };
}
