import { applyOps, type EditOp, type SiteDocument } from '@mirai/site-schema';
import {
  FIELD_LABEL,
  parseEditRequest,
  SECTION_WORDS,
  type Addition,
  type Destination,
  type Device,
  type EditRequest,
  type FieldKind,
  type LayoutAspect,
  type Literal,
  type OwnerName,
  type PageRef,
  type PositionRef,
  type Prohibition,
  type Quantity,
  type SectionKind,
  type SectionRole,
  type Structure,
  type Trend,
} from './edit-request';

export type { FieldKind, SectionKind } from './edit-request';

/**
 * 部分修正の依頼の意図（P1-A-004）。依頼の文から、取り違えやすい意図だけを決定的に読む：
 * - ページの追加（「…のページを追加」「add a … page」「페이지를 추가」）：既存のページに部品を足すことではない
 * - 見出し（「見出し」「heading」「제목」）：部品の見出し（props.heading）で、ページのタイトル（メニュー・タブの
 *   名前）ではない。ページのタイトルは「ページ名」「ページのタイトル」「メニューの名前」と明示された時だけ
 * - 部品の種類（「特長」「よくある質問」「사양」など）：その種類の部品を変える依頼で、ほかの種類の部品の中身は変えない
 * - 変える項目・変えない項目・新しい文言（P1-A-004 の 3 回目。edit-request.ts）：「見出しを「新しい光」に変えて。
 *   ボタンは変更しないで」の「ボタン」は変えない項目で、「Change the heading to New Light」の Light は新しい文言
 * - 4 回目から：読めない項目・限定（だけ・only）・変えない部品・対象を指す今の文言・新しい文言と入れる項目も持ち、
 *   contract.ts の「編集の契約」に使う（読めない項目は変えてよい根拠にしない）
 * 開発用の課題 E04（ページの追加が既存のページへの部品の追加になった）・E13（見出しの変更がページのタイトルの変更に
 * なった）・E05（「特長」のスマホの並びの依頼でメインビジュアルの並びを変えた）の手元の実モデルの誤りと、監査で示された
 * 文から決めた。判定の集合の課題は見ていない
 */
export interface EditIntent {
  addPage: boolean;
  heading: boolean;
  /**
   * 見出しだけの依頼（変える項目が見出しだけで、追加・削除・移動・全体の変更・食い違いがない）。変えない項目・新しい文言の中の
   * 言葉は数えない（P1-A-004 の 3 回目）
   */
  headingOnly: boolean;
  pageTitle: boolean;
  /** 依頼の「変える」の節が名指しした部品の種類（重複なし）。1 種類のときだけ検査に使う */
  sectionTypes: SectionKind[];
  /** 名指しした種類のうち、足す部品の種類（項目の足し先・持ち主の種類は含めない。P1-C-001） */
  createdTypes: SectionKind[];
  /** Named types that receive what the request adds (never sections to create) */
  ownerTypes: SectionKind[];
  /** A section named without its type in an "add" clause: the thing to add, or its owner */
  plainSection: SectionRole | null;
  /** Owners named by another word than a section type: looked up on the site, or asked about */
  ownerNames: OwnerName[];
  /** The section that a clause changes, moves or removes, by another word than a section type */
  targetNames: OwnerName[];
  /** Named types that are said to have or to get what only a page or the site has (colors, the menu, the 3D scene) */
  siteOwners: SectionKind[];
  /** A section of the site is named, but not as the one to change */
  unreadName: string | null;
  /** Something is added to an item that is already there, not to its list */
  intoItem: boolean;
  /** Sections that a button being added links to */
  linkTypes: SectionKind[];
  /** Other names of what a button leads to ("linking to Instagram") */
  linkNames: string[];
  /** The objects of an add verb that has two or more. Each one has to be in the contract */
  additions: Addition[];
  /** Something is to be added, but it wasn't read what */
  unreadAdd: boolean;
  /** A part goes to a named place by a verb that wasn't read: to be added, or a change? */
  unclearPut: EditRequest['unclearPut'];
  /** A part is pointed to by saying that it was added before */
  addedBefore: boolean;
  /** A part named right after a new section: of that section, or of an existing one? */
  unclearOwner: EditRequest['unclearOwner'];
  /** 変えるように頼まれた項目 */
  modify: FieldKind[];
  /** 変えないように頼まれた項目（変わっていたら直させる） */
  keep: FieldKind[];
  /** 「変える」と「変えない」の両方を頼まれた項目（推論せずに確かめる） */
  conflicts: FieldKind[];
  /** 新しい文言（かっこの中と、かっこのない置き換え） */
  replacements: string[];
  /** 追加・削除・移動・非表示など、文言の書き換えでない変更 */
  structural: boolean;
  /** 「全体」「ほか」など、範囲の広い変更 */
  broad: boolean;
  /** 名指ししたが、変えるのか変えないのか読めなかった項目（変えてよい根拠にしない） */
  unresolved: FieldKind[];
  /** 限定（だけ・only）した項目・部品の種類 */
  exclusive: FieldKind[];
  exclusiveSections: SectionKind[];
  /** 「ほかは変えないで」「everything else unchanged」 */
  protectRest: boolean;
  /**
   * 依頼の単位の限定（only・だけ・만。項目の言葉に付かなくても）。変える項目が決まらなければ確かめる（P1-A-004 の 5 回目）
   */
  exclusiveCue: boolean;
  /** 変えないように頼まれた部品の種類 */
  keepSections: SectionKind[];
  /** 変えるとも変えないとも読めない節で名指しした部品の種類（変えてよい根拠にも守る根拠にもしない） */
  unresolvedSections: SectionKind[];
  /** 対象を指す今の文言（「私たちについて」の本文） */
  references: string[];
  /** 新しい文言と、入れる項目 */
  literals: Literal[];
  /** 追加・削除・移動・非表示の種類 */
  structure: Structure[];
  /** 「変える」の節の文 */
  changeText: string;
  inferredLiterals: string[];
  hasQuoted: boolean;
  /** 変える節で名指しした端末（P1-A-004 の 6 回目。端末ごとに分けられない変更は確かめる） */
  devices: Device[];
  /** 変えないように頼まれた端末 */
  keepDevices: Device[];
  /** 並び・表示の変更の面（順番・表示） */
  layoutAspects: LayoutAspect[];
  /** 項目ごとの追加・削除・移動・非表示（cta はボタンそのもの） */
  fieldOps: Partial<Record<FieldKind | 'cta', Structure[]>>;
  /** 限定と食い違う「ほかの項目すべて」 */
  broadOther: boolean;
  /** ほかの部品を基準にした位置（基準は変える項目ではない。P1-A-004 の 7 回目） */
  positions: PositionRef[];
  /** 移動先（先頭・末尾）。In a request that adds something: where the new element goes (P1-C-006) */
  destination: Destination | null;
  /** The place counted from the top of the page, from 2 */
  ordinal: number | null;
  /** The words of a place for what is added that can't be read as one place */
  unclearPlace: string | null;
  /** 変える節の数値・倍率・向き */
  numbers: number[];
  factor: number | null;
  trends: Trend[];
  /** 追加する数 */
  quantity: Quantity;
  /** 明示した禁止（足さない・消さない・動かさない・隠さない） */
  prohibit: Prohibition[];
  /** 変えないように頼まれたが、項目として読めなかったもの */
  keepUnknown: string[];
  /** 名指ししたページと役割 */
  pageRefs: PageRef[];
  /** 「URL を変えて」（ページの URL かボタンのリンク先か決まらない） */
  urlAmbiguous: boolean;
  /** 節ごとの意図（対象・項目・端末・操作を節ごとに結び付ける。節ごとの意図の clauses は空） */
  clauses: EditIntent[];
}

// 「ページを追加」「新しいページ」「ページの追加」。「製品ページに…を追加」（部品の追加）は含めない
const ADD_PAGE = [
  /(ページ|頁)を?\s*(?:(?:1つ|ひとつ|一つ)\s*)?(?:(?:新しく|新規に?)\s*)?(追加|作成|作って|つくって|増やして|足して)/,
  /新しい(ページ|頁)/,
  /(ページ|頁)の(追加|新規作成|作成)/,
  // 英語は冠詞（a・an・one・another）か new を要し、「page」の後に項目の名前（heading・title など）が続くもの
  // （「the services page heading」のようにページが修飾語のもの）は除く（P1-A-004 の再評価で見つけた誤検出）
  /\b(add|create|make|build)\s+(?:(?:a|an|one|another)\s+(?:new\s+)?|new\s+)(?:(?!to\b|on\b|in\b|into\b|onto\b|for\b|of\b)[\w'-]+\s+){0,3}page\b(?!\s+(?:heading|headline|title|name|header|hero|layout|section|text|content|copy|body|button|cta|image|photo|background|colou?r|design|url|link|slug|order|menu|navigation|nav)\b)/i,
  /(?<!\b(?:the|this|that|on|in|of|to)\s+)\bnew\s+(?:[\w'-]+\s+){0,2}page\b(?!\s+(?:heading|headline|title|name|header|hero|layout|section|text|content|copy|body|button|cta|image|photo|background|colou?r|design|url|link|slug|order|menu|navigation|nav)\b)/i,
  /페이지(를|을)?\s*(?:(?:하나|한\s*개|\d+\s*개)\s*)?(새로\s*)?(추가|만들|생성)/,
  /새\s*(로운\s*)?페이지/,
];

/** doc: the site, so that its pages can be named by their titles */
export function editIntent(instruction: string, doc?: Pick<SiteDocument, 'pages'>): EditIntent {
  const sections = (doc?.pages ?? []).flatMap((p) =>
    p.sections.map((s) => ({
      type: s.type as SectionKind,
      heading: String((s.props as { heading?: unknown }).heading ?? ''),
    })),
  );
  return intentOf(
    parseEditRequest(
      instruction,
      doc?.pages.map((p) => p.title),
      sections,
    ),
  );
}

function intentOf(req: EditRequest): EditIntent {
  // ページの追加は「変える」の節（新しい文言・「変えない」の節を除く）で読む
  // 作るページの名指し（「Add one case study page」「시공 사례 페이지를 하나 추가」）もページの追加（P1-A-004 の 7 回目の行列：
  // 韓国語の数の付いた言い方を読めず、範囲を狭めない契約になっていた）
  const addPage =
    ADD_PAGE.some((r) => r.test(req.changeText)) || req.pageRefs.some((r) => r.role === 'created');
  const pageTitle = req.modify.includes('pageTitle');
  const heading = req.modify.includes('heading') && !pageTitle;
  return {
    addPage,
    heading,
    headingOnly:
      heading &&
      !addPage &&
      !req.structural &&
      !req.broad &&
      !req.conflicts.length &&
      req.modify.every((f) => f === 'heading'),
    pageTitle,
    sectionTypes: req.sections,
    createdTypes: req.createdSections,
    ownerTypes: req.ownerSections,
    plainSection: req.plainSection,
    ownerNames: req.ownerNames,
    targetNames: req.targetNames,
    siteOwners: req.siteOwners,
    unreadName: req.unreadName,
    intoItem: req.intoItem,
    linkTypes: req.linkSections,
    linkNames: req.linkNames,
    additions: req.additions,
    unreadAdd: req.unreadAdd,
    unclearPut: req.unclearPut,
    addedBefore: req.addedBefore,
    unclearOwner: req.unclearOwner,
    modify: req.modify,
    keep: req.keep,
    conflicts: req.conflicts,
    replacements: req.replacements,
    structural: req.structural,
    broad: req.broad,
    unresolved: req.unresolved,
    exclusive: req.exclusive,
    exclusiveSections: req.exclusiveSections,
    protectRest: req.protectRest,
    exclusiveCue: req.exclusiveCue,
    keepSections: req.keepSections,
    unresolvedSections: req.unresolvedSections,
    references: req.references,
    literals: req.literals,
    structure: req.structure,
    changeText: req.changeText,
    inferredLiterals: req.inferredLiterals,
    hasQuoted: req.hasQuoted,
    devices: req.devices,
    keepDevices: req.keepDevices,
    layoutAspects: req.layoutAspects,
    fieldOps: req.fieldOps,
    broadOther: req.broadOther,
    positions: req.positions,
    destination: req.destination,
    ordinal: req.ordinal,
    unclearPlace: req.unclearPlace,
    numbers: req.numbers,
    factor: req.factor,
    trends: req.trends,
    quantity: req.quantity,
    prohibit: req.prohibit,
    keepUnknown: req.keepUnknown,
    pageRefs: req.pageRefs,
    urlAmbiguous: req.urlAmbiguous,
    clauses: req.clauses.map(intentOf),
  };
}

/**
 * 仕組みが作る部分修正（描画の確認の修正など。利用者の文ではない）の意図。変える項目と守る項目を型で受け取り、依頼の文は
 * 読まない（文の言い方で契約が変わらないように）。変える項目だけに限定し（exclusive）、契約は項目の指定（allowedPaths）
 * との重なりになる。利用者の依頼には使わない（runEditP1 の structured は仕組みの中からだけ渡す）
 */
export function structuredIntent(modify: FieldKind[], keep: FieldKind[]): EditIntent {
  const heading = modify.includes('heading');
  return {
    addPage: false,
    heading,
    headingOnly: heading && modify.every((f) => f === 'heading'),
    pageTitle: false,
    sectionTypes: [],
    createdTypes: [],
    ownerTypes: [],
    plainSection: null,
    ownerNames: [],
    targetNames: [],
    siteOwners: [],
    unreadName: null,
    intoItem: false,
    linkTypes: [],
    linkNames: [],
    additions: [],
    unreadAdd: false,
    unclearPut: null,
    addedBefore: false,
    unclearOwner: null,
    modify: [...modify],
    keep: keep.filter((f) => !modify.includes(f)),
    conflicts: [],
    replacements: [],
    structural: false,
    broad: false,
    unresolved: [],
    exclusive: [...modify],
    exclusiveSections: [],
    protectRest: false,
    exclusiveCue: false,
    keepSections: [],
    unresolvedSections: [],
    references: [],
    literals: [],
    structure: [],
    changeText: '',
    inferredLiterals: [],
    hasQuoted: false,
    devices: [],
    keepDevices: [],
    layoutAspects: [],
    fieldOps: {},
    broadOther: false,
    positions: [],
    destination: null,
    ordinal: null,
    unclearPlace: null,
    numbers: [],
    factor: null,
    trends: [],
    quantity: { min: 1, max: 1, explicit: false },
    prohibit: [],
    keepUnknown: [],
    pageRefs: [],
    urlAmbiguous: false,
    clauses: [],
  };
}

/**
 * 依頼が 1 種類だけ名指しした部品の種類（2 種類以上・なしは null。検査しない）。In a request of several changes, a type that is only
 * added is not what the other changes are about: "change the heading and add a FAQ section" changes the hero (feedback 2).
 * The contract of each clause decides what may change there. A section named by another word ("お客様の声") is one more
 */
export function namedSectionType(intent: EditIntent): SectionKind | null {
  const byName = [...intent.ownerNames, ...intent.targetNames].some((o) => o.sure);
  if (intent.sectionTypes.length !== 1 || byName) return null;
  const type = intent.sectionTypes[0]!;
  return intent.clauses.length && intent.createdTypes.includes(type) ? null : type;
}

/** ページの先頭の見出し（メインビジュアルの見出し）。ページを選んで「見出し」と言われたときに指すもの */
export function mainHeading(
  page: SiteDocument['pages'][number],
): { sectionId: string; heading: string } | null {
  for (const s of page.sections) {
    const h = (s.props as { heading?: unknown }).heading;
    if (typeof h === 'string' && h.trim()) return { sectionId: s.id, heading: h };
  }
  return null;
}

/**
 * 範囲の中の、見出しの候補（部品はその見出し、ページは先頭の見出し、ページ・部品のない範囲はすべてのページの先頭）。
 * 依頼が部品の種類を名指ししていれば（「特長の見出し」）、範囲の中のその種類の部品の見出しを候補にする（なければ従来どおり）
 */
export function headingCandidates(
  focus: string[],
  doc: SiteDocument,
  type?: SectionKind | null,
): { pageId: string; pageTitle: string; sectionId: string; heading: string }[] {
  if (type) {
    const typed = typedHeadingCandidates(focus, doc, type);
    if (typed.length) return typed;
  }
  const out = new Map<
    string,
    { pageId: string; pageTitle: string; sectionId: string; heading: string }
  >();
  const refs = focus.map((r) => r.split(':') as [string, string | undefined]);
  const pageOrSection = refs.filter(([k, id]) => id && (k === 'page' || k === 'section'));
  const pages = pageOrSection.length
    ? pageOrSection
    : doc.pages.map((p) => ['page', p.id] as [string, string]);
  for (const [kind, id] of pages) {
    if (kind === 'section') {
      const p = doc.pages.find((x) => x.sections.some((s) => s.id === id));
      const s = p?.sections.find((x) => x.id === id);
      const h = (s?.props as { heading?: unknown } | undefined)?.heading;
      if (p && s && typeof h === 'string' && h.trim())
        out.set(s.id, { pageId: p.id, pageTitle: p.title, sectionId: s.id, heading: h });
    } else {
      const p = doc.pages.find((x) => x.id === id);
      const m = p && mainHeading(p);
      if (p && m) out.set(m.sectionId, { pageId: p.id, pageTitle: p.title, ...m });
    }
  }
  return [...out.values()];
}

function typedHeadingCandidates(
  focus: string[],
  doc: SiteDocument,
  type: SectionKind,
): { pageId: string; pageTitle: string; sectionId: string; heading: string }[] {
  const refs = focus.map((r) => r.split(':') as [string, string | undefined]);
  const pageOrSection = refs.filter(([k, id]) => id && (k === 'page' || k === 'section'));
  const inFocus = (pageId: string, sectionId: string) =>
    !pageOrSection.length ||
    pageOrSection.some(([k, id]) => (k === 'page' ? id === pageId : id === sectionId));
  return doc.pages.flatMap((p) =>
    p.sections
      .filter((s) => s.type === type && inFocus(p.id, s.id))
      .flatMap((s) => {
        const h = (s.props as { heading?: unknown }).heading;
        return typeof h === 'string' && h.trim()
          ? [{ pageId: p.id, pageTitle: p.title, sectionId: s.id, heading: h }]
          : [];
      }),
  );
}

type Loc = 'ja' | 'en' | 'ko';

/**
 * 対象がはっきりしないときの、決定的な確認の質問（推論しない・版を作らない）。null は確かめなくてよい
 * - ページの追加を、ページを追加できない範囲（部品・演出・ページを選んだ・変えてよい項目を指定した）で頼まれた
 * - 見出しの変更で、範囲の中に見出しの候補が 2 つ以上ある（どれを変えるか決まらない）
 */
export function clarifyQuestion(
  intent: EditIntent,
  input: {
    userScope: string[] | null | undefined;
    allowedPaths: string[] | null | undefined;
    focus: string[];
    doc: SiteDocument;
    responseLocale: Loc;
  },
): string | null {
  const { userScope, allowedPaths, focus, doc, responseLocale: loc } = input;
  const scoped = !!userScope?.length && !userScope.includes('site');
  if (intent.addPage && scoped && (allowedPaths?.length || !userScope!.includes('pages'))) {
    const where = describeScope(userScope!, doc);
    return {
      ja: `選んだ範囲（${where}）の中には新しいページを追加できません。新しいページとして追加しますか（部品の選択を外して、もう一度依頼してください）？ それとも、選んだページに部品として追加しますか？`,
      en: `A new page can't be added inside the selected area (${where}). Do you want a new page (clear the selection and ask again), or a new section on the selected page?`,
      ko: `선택한 범위(${where}) 안에는 새 페이지를 추가할 수 없습니다. 새 페이지로 추가할까요(선택을 해제하고 다시 요청해 주세요)? 아니면 선택한 페이지에 섹션으로 추가할까요?`,
    }[loc];
  }
  // 節に分けた依頼（「トップの見出しを…、製品ページの小見出しを…」）は、節ごとに名指しした対象で、契約が見出しの候補を
  // 決める（決まらなければ契約が確かめる）。依頼全体の範囲の見出しの候補で確かめない（P1-A-004 の 8 回目）
  // (A section with a name is looked up by the contract as well)
  const named = intent.targetNames.some((o) => o.sure);
  if (intent.heading && !intent.addPage && !intent.clauses.length && !named) {
    const cands = headingCandidates(focus, doc, namedSectionType(intent));
    if (cands.length > 1) {
      const list = cands
        .slice(0, 6)
        .map((c) => `「${c.pageTitle}」の「${c.heading}」`)
        .join(loc === 'ja' ? '、' : ', ');
      return {
        ja: `どの見出しを変えますか？ 候補：${list}。ページか部品を選んで、もう一度依頼してください。`,
        en: `Which heading should change? Candidates: ${list}. Select the page or section and ask again.`,
        ko: `어느 제목을 바꿀까요? 후보: ${list}. 페이지나 섹션을 선택하고 다시 요청해 주세요.`,
      }[loc];
    }
    // 見出しだけの依頼で、範囲の中に見出しがない（部品・演出を選んだなど）：サイトの見出しを候補に挙げて確かめる
    if (intent.headingOnly && !cands.length && !allowedPaths?.length) {
      const all = headingCandidates([], doc)
        .slice(0, 6)
        .map((c) => `「${c.pageTitle}」の「${c.heading}」`)
        .join(loc === 'ja' ? '、' : ', ');
      const where = describeScope(focus, doc);
      return {
        ja: `選んだ範囲（${where}）に見出しが見つかりません。どの見出しを変えますか？${all ? ` 候補：${all}。` : ''}見出しのある部品かページを選んで、もう一度依頼してください。`,
        en: `No heading was found in the selected area (${where}). Which heading should change?${all ? ` Candidates: ${all}.` : ''} Select the section or page with that heading and ask again.`,
        ko: `선택한 범위(${where})에서 제목을 찾지 못했습니다. 어느 제목을 바꿀까요?${all ? ` 후보: ${all}.` : ''} 제목이 있는 섹션이나 페이지를 선택하고 다시 요청해 주세요.`,
      }[loc];
    }
  }
  return null;
}

const CTA_KEYS = ['primaryCta', 'secondaryCta', 'primary', 'secondary'] as const;
type Section = SiteDocument['pages'][number]['sections'][number];

/**
 * 部品の中で、項目に当たる props のパス（変えてよい項目にする）。部品にない項目・文言でない項目は空（契約では
 * 「部品にない項目」として確かめる）。本文はメインビジュアルでは小見出し（説明の文）、ボタンは部品にあるボタン
 * （主・副）の文言・リンク先、フォームの送信ボタンの文言（submitLabel）
 */
export function fieldPaths(field: FieldKind, section: Section): string[] {
  const props = section.props as Record<string, unknown>;
  const ctas = CTA_KEYS.filter((k) => props[k] && typeof props[k] === 'object');
  switch (field) {
    case 'heading':
      return ['props.heading'];
    case 'subheading':
      return section.type === 'hero' ? ['props.subheading'] : [];
    case 'body':
      return section.type === 'hero'
        ? ['props.subheading']
        : 'body' in props || ['text', 'cta', 'contact_form'].includes(section.type)
          ? ['props.body']
          : [];
    case 'ctaLabel':
      return section.type === 'contact_form'
        ? ['props.submitLabel']
        : ctas.map((k) => `props.${k}.label`);
    case 'ctaAction':
      return ctas.map((k) => `props.${k}.action`);
    default:
      return [];
  }
}

/** 変わったパス（文書全体の表記）が、どの項目に当たるか（変えない項目の検査に使う） */
export function fieldsOfPath(path: string): FieldKind[] {
  const sec = /^pages\[[^\]]+\]\.sections\[[^\]]+\]\.(.+)$/.exec(path);
  if (sec) {
    const rest = sec[1]!;
    if (rest.startsWith('layout')) return ['layout'];
    // The look of a section: the picture behind the text, its own colors, and everything about room and size
    if (/^style\.background\.(?:asset|dim)/.test(rest)) return ['image'];
    if (/^style\.(?:background|color)/.test(rest)) return ['theme'];
    if (rest.startsWith('style')) return ['layout'];
    const prop = /^props\.([A-Za-z]+)(.*)$/.exec(rest);
    if (!prop) return [];
    const [, key, tail] = prop as unknown as [string, string, string];
    if (key === 'heading') return ['heading'];
    if (key === 'subheading') return ['subheading', 'body'];
    if (key === 'body') return ['body'];
    if ((CTA_KEYS as readonly string[]).includes(key))
      return tail.startsWith('.label')
        ? ['ctaLabel']
        : tail.startsWith('.action')
          ? ['ctaAction']
          : ['ctaLabel', 'ctaAction'];
    // フォーム（contact_form）の項目：送信ボタンの文言はボタンの文言でもある（P1-A-004 の 5 回目：「フォームは変えない」で
    // 送信後の文・入力欄・目的の変更を見逃さない）
    if (key === 'submitLabel') return ['ctaLabel', 'form'];
    if (key === 'successMessage' || key === 'purpose' || key === 'fields') return ['form'];
    // 項目の中の画像（事例のカードの画像）は、項目でもあり画像でもある
    if (key === 'items' || key === 'rows')
      return /^\[[^\]]+\]\.(?:image|media|photo|picture|icon)/i.test(tail)
        ? ['items', 'image']
        : ['items'];
    if (/image|media|photo|picture|logo|icon|video|background/i.test(key)) return ['image'];
    return [];
  }
  if (/^pages\[[^\]]+\]\.scene\.(?:fallbackImage|objects\[[^\]]+\]\.image)/.test(path))
    return ['scene', 'image'];
  if (/^pages\[[^\]]+\]\.scene/.test(path)) return ['scene'];
  if (/^pages\[[^\]]+\]\.title$/.test(path)) return ['pageTitle'];
  if (/^pages\[[^\]]+\]\.slug$/.test(path)) return ['slug'];
  if (/^pages\[[^\]]+\]\.(?:seo|description)(?:\.|$)/.test(path)) return ['seo'];
  if (path.startsWith('navigation')) return ['navigation'];
  if (path.startsWith('theme')) return ['theme'];
  return [];
}

function valueIn(section: Section, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined),
      section,
    );
}

/** 文書全体のパスを、直しの依頼の書き方（section:<id>.props.x ／ page:<id>.x）にする */
export function shortPath(p: string): string {
  return p
    .replace(/^pages\[[^\]]+\]\.sections\[([^\]]+)\]\.?/, 'section:$1.')
    .replace(/^pages\[([^\]]+)\]\.?/, 'page:$1.')
    .replace(/\.$/, '');
}

const labels = (fields: FieldKind[], loc: Loc = 'ja') =>
  fields.map((f) => FIELD_LABEL[f][loc]).join(loc === 'ja' ? '・' : ', ');

/**
 * 「変える」と「変えない」の両方を頼まれた項目があるときの、確認の質問（推論しない・版を作らない）。範囲の中の部品が
 * 1 つに決まれば、その項目の今の値も示す
 */
export function conflictQuestion(
  intent: EditIntent,
  input: { focus: string[]; doc: SiteDocument; responseLocale: Loc },
): string | null {
  if (!intent.conflicts.length) return null;
  const { focus, doc, responseLocale: loc } = input;
  const cands = headingCandidates(focus, doc, namedSectionType(intent));
  const section =
    cands.length === 1
      ? doc.pages
          .find((p) => p.id === cands[0]!.pageId)
          ?.sections.find((x) => x.id === cands[0]!.sectionId)
      : undefined;
  const now = section
    ? intent.conflicts
        .flatMap((f) => fieldPaths(f, section).map((p) => valueIn(section, p)))
        .filter((v): v is string => typeof v === 'string')
    : [];
  const names = labels(intent.conflicts, loc);
  const cur = now.length
    ? {
        ja: `（今は「${now.join('」「')}」）`,
        en: ` (now "${now.join('", "')}")`,
        ko: `(현재 "${now.join('", "')}")`,
      }[loc]
    : '';
  return {
    ja: `依頼の中に、${names}${cur}を「変える」指示と「変えない」指示の両方があります。${names}は変えますか？ 変える場合は新しい内容を、変えない場合は変える項目だけを書いて、もう一度依頼してください。`,
    en: `The request both asks to change and to keep the ${names}${cur}. Should the ${names} change? If so, include the new wording; if not, name only the fields to change, and ask again.`,
    ko: `요청에 ${names}${cur}을(를) 바꾸라는 지시와 바꾸지 말라는 지시가 함께 있습니다. ${names}을(를) 바꿀까요? 바꾼다면 새 내용을, 바꾸지 않는다면 바꿀 항목만 적어서 다시 요청해 주세요.`,
  }[loc];
}

function describeScope(scope: string[], doc: SiteDocument): string {
  return scope
    .map((ref) => {
      const [kind, id] = ref.split(':');
      if (kind === 'section') {
        const p = doc.pages.find((x) => x.sections.some((s) => s.id === id));
        const s = p?.sections.find((x) => x.id === id);
        const h = (s?.props as { heading?: unknown } | undefined)?.heading;
        return typeof h === 'string' ? h : (s?.type ?? ref);
      }
      if (kind === 'page' || kind === 'scene')
        return doc.pages.find((p) => p.id === id)?.title ?? ref;
      return ref;
    })
    .join('、');
}

const PAGE_OPS = new Set([
  'add_section',
  'update_section',
  'remove_section',
  'move_section',
  'set_section_layout',
  'update_scene',
  'set_scene',
  'update_page',
  'remove_page',
  'move_page',
]);

/**
 * 依頼の意図に合わない操作の問題（再依頼に使う。決定的）。意図がはっきりしているときに、頼まれた対象・項目だけを
 * 変えるための検査で、モデルが直せなければ保存しない（対象外の変更として失敗にする）
 */
export function intentProblems(intent: EditIntent, ops: EditOp[], doc: SiteDocument): string[] {
  const problems: string[] = [];
  const existing = new Set(doc.pages.map((p) => p.id));
  if (intent.addPage) {
    const added = ops.filter((o) => o.op === 'add_page');
    if (!added.length)
      problems.push(
        '依頼は新しいページの追加です。add_page で新しいページを 1 つ作り、set_navigation でメニューの末尾に加えてください（既存のページに部品を足さない）',
      );
    const touched = [
      ...new Set(
        ops
          .filter((o) => PAGE_OPS.has(o.op))
          .map((o) => (o as { pageId?: string }).pageId)
          .filter((id): id is string => !!id && existing.has(id)),
      ),
    ];
    if (touched.length)
      problems.push(
        `依頼は新しいページの追加です。既存のページ（${touched.join(', ')}）は変えないでください`,
      );
    for (const o of ops)
      if (o.op === 'set_navigation' && !keepsExistingNav(doc.navigation.items, o.items))
        problems.push(
          'メニュー（set_navigation）の既存の項目は、名前・リンク先・並びを変えずに残し、新しいページの項目だけを加えてください',
        );
  }
  if (intent.heading && !intent.pageTitle) {
    for (const o of ops) {
      if (o.op === 'update_page' && 'title' in (o.changes as Record<string, unknown>)) {
        const p = doc.pages.find((x) => x.id === o.pageId);
        const m = p && mainHeading(p);
        problems.push(
          `「見出し」は部品の見出し（update_section の props.heading）です。ページのタイトル（update_page の title。メニュー・タブの名前）は変えないでください${m ? `。このページの見出しは section:${m.sectionId} の props.heading「${m.heading}」です` : ''}`,
        );
      }
      if (o.op === 'set_navigation')
        problems.push('「見出し」の変更では、メニュー（set_navigation）は変えないでください');
    }
  }
  const type = namedSectionType(intent);
  if (type && !intent.addPage) {
    const p = otherSectionProblem(type, ops, doc);
    if (p) problems.push(p);
  }
  return [...new Set(problems)];
}

/**
 * 依頼が名指しした種類のほかの部品の中身を変える・消す操作の問題（決定的）。操作を当てた結果で比べ、値の変わらない
 * 操作（同じ値の書き直し）は数えない。部品の並びの変化（追加・移動に伴うもの）は見ない。当てられない操作はここでは
 * 見ない（後の検証で再依頼になる）
 */
function otherSectionProblem(type: SectionKind, ops: EditOp[], doc: SiteDocument): string | null {
  let after: SiteDocument;
  try {
    after = applyOps(doc, ops).document;
  } catch {
    return null;
  }
  const wrong: string[] = [];
  for (const p of doc.pages)
    for (const s of p.sections) {
      if (s.type === type) continue;
      const a = after.pages.find((x) => x.id === p.id)?.sections.find((x) => x.id === s.id);
      if (!a || stable(a) !== stable(s)) wrong.push(`section:${s.id}（${s.type}）`);
    }
  if (!wrong.length) return null;
  const label = SECTION_WORDS.find(([t]) => t === type)![1].ja;
  const cands = doc.pages.flatMap((p) =>
    p.sections.filter((s) => s.type === type).map((s) => `section:${s.id}（${p.title}）`),
  );
  return `依頼は「${label}」（${type}）の部品です。ほかの部品（${wrong.slice(0, 6).join(', ')}）は変えないでください${
    cands.length ? `。「${label}」の部品：${cands.slice(0, 6).join('、')}` : ''
  }`;
}

/** キーの順序に依らない JSON の文字列（値の比較用） */
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : x,
  );
}

/** 既存のメニューの項目が、名前・リンク先・並びを変えずに残っているか（新しい項目の追加だけを許す） */
function keepsExistingNav(
  before: SiteDocument['navigation']['items'],
  after: SiteDocument['navigation']['items'],
): boolean {
  const kept = after.filter((a) => before.some((b) => b.id === a.id || b.pageId === a.pageId));
  if (kept.length !== before.length) return false;
  return before.every(
    (b, i) => kept[i]!.label === b.label && kept[i]!.pageId === b.pageId && kept[i]!.id === b.id,
  );
}
