import { applyOps, partEditViolations, type EditOp, type SiteDocument } from '@mirai/site-schema';

/**
 * 部分修正の依頼の意図（P1-A-004）。依頼の文から、取り違えやすい意図だけを決定的に読む：
 * - ページの追加（「…のページを追加」「add a … page」「페이지를 추가」）：既存のページに部品を足すことではない
 * - 見出し（「見出し」「heading」「제목」）：部品の見出し（props.heading）で、ページのタイトル（メニュー・タブの
 *   名前）ではない。ページのタイトルは「ページ名」「ページのタイトル」「メニューの名前」と明示された時だけ
 * - 部品の種類（「特長」「よくある質問」「사양」など）：その種類の部品を変える依頼で、ほかの種類の部品の中身は変えない
 * 開発用の課題 E04（ページの追加が既存のページへの部品の追加になった）・E13（見出しの変更がページのタイトルの変更に
 * なった）・E05（「特長」のスマホの並びの依頼でメインビジュアルの並びを変えた）の手元の実モデルの誤りから決めた。
 * 保留の課題は見ていない。読めない依頼は意図なし（従来どおり）とする。かぎかっこ・引用符の中（新しい文言）は読まない
 */
export interface EditIntent {
  addPage: boolean;
  heading: boolean;
  /**
   * 見出しだけの依頼（見出しのほかの項目・部品・演出の言葉がない）。対象の見出しが 1 つに決まれば、その見出しの
   * 文言（props.heading）だけを変えてよい（P1-A-004 の 2 回目）。複数の項目を名指しした依頼は従来どおり
   */
  headingOnly: boolean;
  pageTitle: boolean;
  /** 依頼の文が名指しした部品の種類（重複なし）。1 種類のときだけ検査に使う */
  sectionTypes: SectionKind[];
}

type SectionType = SiteDocument['pages'][number]['sections'][number]['type'];
export type SectionKind = Extract<
  SectionType,
  'hero' | 'features' | 'faq' | 'specs' | 'cases' | 'gallery'
>;
// 部品の種類の言い方（日本語・英語・韓国語）。ボタン・問い合わせ・本文は部品の種類を決めない（ページや項目の名前にも使う）ので含めない
const SECTION_WORDS: [SectionKind, Record<'ja' | 'en' | 'ko', string>, RegExp][] = [
  [
    'hero',
    { ja: 'メインビジュアル', en: 'hero', ko: '메인 비주얼' },
    /メインビジュアル|ヒーロー|\bhero\b|메인\s*비주얼|히어로/i,
  ],
  [
    'features',
    { ja: '特長', en: 'features', ko: '특징' },
    /特長|特徴|\bfeatures\b|\bfeature\s+section\b|특징|특장점/i,
  ],
  [
    'faq',
    { ja: 'よくある質問', en: 'FAQ', ko: '자주 묻는 질문' },
    /よくある質問|\bFAQs?\b|\bQ\s*&\s*A\b|frequently\s+asked|자주\s*묻는\s*질문/i,
  ],
  [
    'specs',
    { ja: '仕様', en: 'specs', ko: '사양' },
    /仕様|スペック|\bspec(?:s|ifications?)\b|사양|스펙/i,
  ],
  ['cases', { ja: '事例', en: 'case studies', ko: '사례' }, /事例|\bcase\s+stud(?:y|ies)\b|사례/i],
  ['gallery', { ja: 'ギャラリー', en: 'gallery', ko: '갤러리' }, /ギャラリー|\bgallery\b|갤러리/i],
];

/** かぎかっこ・二重かぎ・引用符の中（新しい文言）を除く。「見出しを「よくある質問」に」の「よくある質問」は種類ではない */
export function withoutQuoted(s: string): string {
  return s.replace(/「[^」]*」|『[^』]*』|"[^"]*"|“[^”]*”/g, ' ');
}

// 「ページを追加」「新しいページ」「ページの追加」。「製品ページに…を追加」（部品の追加）は含めない
const ADD_PAGE = [
  /(ページ|頁)を?\s*(1つ|ひとつ|一つ)?\s*(新しく|新規に?)?\s*(追加|作成|作って|つくって|増やして|足して)/,
  /新しい(ページ|頁)/,
  /(ページ|頁)の(追加|新規作成|作成)/,
  // 英語は冠詞（a・an・one・another）か new を要し、「page」の後に項目の名前（heading・title など）が続くもの
  // （「the services page heading」のようにページが修飾語のもの）は除く（P1-A-004 の再評価で見つけた誤検出）
  /\b(add|create|make|build)\s+(?:(?:a|an|one|another)\s+(?:new\s+)?|new\s+)(?:(?!to\b|on\b|in\b|into\b|onto\b|for\b|of\b)[\w'-]+\s+){0,3}page\b(?!\s+(?:heading|headline|title|name|header|hero|layout|section|text|content|copy|body|button|cta|image|photo|background|colou?r|design|url|link|slug|order|menu|navigation|nav)\b)/i,
  /(?<!\b(?:the|this|that|on|in|of|to)\s+)\bnew\s+(?:[\w'-]+\s+){0,2}page\b(?!\s+(?:heading|headline|title|name|header|hero|layout|section|text|content|copy|body|button|cta|image|photo|background|colou?r|design|url|link|slug|order|menu|navigation|nav)\b)/i,
  /페이지(를|을)?\s*(새로\s*)?(추가|만들|생성)/,
  /새\s*(로운\s*)?페이지/,
];
// 小見出し・부제목（副題）は見出しではない（部品の別の項目）
const HEADING = [
  /(?<!小)見出し|ヘッドライン/,
  /\bheading\b|\bheadline\b/i,
  /(?<!부)제목|헤드라인|표제/,
];
const PAGE_TITLE = [
  /(ページ|頁)(の)?\s*(名|名前|タイトル|題名)/,
  /(タブ|メニュー)(の)?\s*(名|名前|表示名|タイトル|項目)/,
  /\bpage\s+(title|name)\b|\b(tab|menu|navigation)\s+(title|name|label|item)\b/i,
  /페이지\s*(의\s*)?(이름|제목|명)|메뉴\s*(의\s*)?(이름|명|항목)|탭\s*(의\s*)?(이름|제목)/,
];

/**
 * 見出しのほかの項目・部品・演出・構造を名指しする言葉（日本語・英語・韓国語）。1 つでもあれば見出しだけの依頼ではない
 * （「見出しとボタンの文言を変えて」は両方を変えてよい）。言葉が漏れたときは従来どおり（制限しない）になる
 */
const OTHER_FIELDS = [
  /小見出し|サブ(見出し|タイトル)|副題|説明|本文|文章|テキスト|ボタン|CTA|リンク|画像|写真|背景|色|カラー|並び|順番|順序|位置|レイアウト|項目|回転|照明|ライト|明るさ|カメラ|3D|演出|フォーム|価格|料金|余白|フォント|書体|サイズ|表示|削除|消し|全体|ほかの|他の|一緒に|あわせて|併せて|それから|あと/i,
  /\b(sub-?heading|sub-?title|tagline|description|body|paragraph|button|cta|link|image|photo|picture|background|colou?r|order|position|layout|items?|rotat\w*|lighting|light|camera|3d|scene|animation|form|price|font|size|hide|show|remove|delete|also|as well|everything|whole|rest)\b|(?<!\b(?:heading|headline)\s)\b(?:text|copy)\b/i,
  /부제목|부제|설명|본문|텍스트|버튼|링크|이미지|사진|배경|색|컬러|순서|위치|레이아웃|항목|회전|조명|카메라|3D|연출|양식|폼|가격|글꼴|폰트|크기|숨기|삭제|전체|다른|함께|그리고|또/,
];

export function editIntent(instruction: string): EditIntent {
  const s = withoutQuoted(instruction.normalize('NFKC'));
  const pageTitle = PAGE_TITLE.some((r) => r.test(s));
  const addPage = ADD_PAGE.some((r) => r.test(s));
  const heading = HEADING.some((r) => r.test(s)) && !pageTitle;
  return {
    addPage,
    heading,
    headingOnly: heading && !addPage && !OTHER_FIELDS.some((r) => r.test(s)),
    pageTitle,
    sectionTypes: SECTION_WORDS.filter(([, , r]) => r.test(s)).map(([t]) => t),
  };
}

/** 依頼が 1 種類だけ名指しした部品の種類（2 種類以上・なしは null。検査しない） */
export function namedSectionType(intent: EditIntent): SectionKind | null {
  return intent.sectionTypes.length === 1 ? intent.sectionTypes[0]! : null;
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
  if (intent.heading && !intent.addPage) {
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

/**
 * 見出しだけの依頼で、変える見出しが 1 つに決まるときの対象（P1-A-004 の 2 回目）。範囲（ページ・部品・対象の特定の
 * 結果）の中の候補がちょうど 1 つのときだけ返す（複数・なしは clarifyQuestion が確かめる）。変えてよい項目
 * （allowedPaths）を利用者が指定したときは、その指定で確かめるので返さない
 */
export function resolveHeadingTarget(
  intent: EditIntent,
  focus: string[],
  doc: SiteDocument,
  allowedPaths: string[] | null | undefined,
): { pageId: string; sectionId: string; heading: string } | null {
  if (!intent.headingOnly || allowedPaths?.length) return null;
  const cands = headingCandidates(focus, doc, namedSectionType(intent));
  if (cands.length !== 1) return null;
  const { pageId, sectionId, heading } = cands[0]!;
  return { pageId, sectionId, heading };
}

/**
 * 見出しだけの依頼の出力が、決まった見出しの文言（props.heading）のほかを変えていないか（決定的）。小見出し・
 * ボタン・ほかの部品・ページ・メニュー・3D の変更は問題にして直させ、直らなければ保存しない（対象外の変更として失敗）。
 * 当てられない操作はここでは見ない（後の検証で再依頼になる）
 */
export function headingFieldProblems(
  target: { pageId: string; sectionId: string; heading: string },
  ops: EditOp[],
  doc: SiteDocument,
): string[] {
  let after: SiteDocument;
  try {
    after = applyOps(doc, ops).document;
  } catch {
    return [];
  }
  const outside = partEditViolations(
    doc,
    after,
    [`section:${target.sectionId}`],
    ['props.heading'],
  ).map((p) =>
    p
      .replace(/^pages\[[^\]]+\]\.sections\[([^\]]+)\]\.?/, 'section:$1.')
      .replace(/^pages\[([^\]]+)\]\.?/, 'page:$1.')
      .replace(/\.$/, ''),
  );
  if (!outside.length) return [];
  return [
    `依頼は見出しだけの変更です。変えてよいのは section:${target.sectionId} の props.heading（今は「${target.heading}」）だけです。ほかの項目・部品（${[...new Set(outside)].slice(0, 6).join(', ')}）は変えないでください`,
  ];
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
