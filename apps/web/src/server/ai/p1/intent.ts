import type { EditOp, SiteDocument } from '@mirai/site-schema';

/**
 * 部分修正の依頼の意図（P1-A-004）。依頼の文から、取り違えやすい 2 つの意図だけを決定的に読む：
 * - ページの追加（「…のページを追加」「add a … page」「페이지를 추가」）：既存のページに部品を足すことではない
 * - 見出し（「見出し」「heading」「제목」）：部品の見出し（props.heading）で、ページのタイトル（メニュー・タブの
 *   名前）ではない。ページのタイトルは「ページ名」「ページのタイトル」「メニューの名前」と明示された時だけ
 * 開発用の課題 E04（ページの追加が既存のページへの部品の追加になった）・E13（見出しの変更がページのタイトルの変更に
 * なった）の手元の実モデルの誤りから決めた。保留の課題は見ていない。読めない依頼は意図なし（従来どおり）とする
 */
export interface EditIntent {
  addPage: boolean;
  heading: boolean;
  pageTitle: boolean;
}

// 「ページを追加」「新しいページ」「ページの追加」。「製品ページに…を追加」（部品の追加）は含めない
const ADD_PAGE = [
  /(ページ|頁)を?\s*(1つ|ひとつ|一つ)?\s*(新しく|新規に?)?\s*(追加|作成|作って|つくって|増やして|足して)/,
  /新しい(ページ|頁)/,
  /(ページ|頁)の(追加|新規作成|作成)/,
  /\b(add|create|make|build)\s+(a|an|one|another)?\s*(new\s+)?(?:(?!to\b|on\b|in\b|into\b|onto\b|for\b|of\b)[\w'-]+\s+){0,3}page\b/i,
  /\bnew\s+(?:[\w'-]+\s+){0,2}page\b/i,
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

export function editIntent(instruction: string): EditIntent {
  const s = instruction.normalize('NFKC');
  const pageTitle = PAGE_TITLE.some((r) => r.test(s));
  return {
    addPage: ADD_PAGE.some((r) => r.test(s)),
    heading: HEADING.some((r) => r.test(s)) && !pageTitle,
    pageTitle,
  };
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

/** 範囲の中の、見出しの候補（部品はその見出し、ページは先頭の見出し、ページ・部品のない範囲はすべてのページの先頭） */
export function headingCandidates(
  focus: string[],
  doc: SiteDocument,
): { pageId: string; pageTitle: string; sectionId: string; heading: string }[] {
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
    const cands = headingCandidates(focus, doc);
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
  }
  return null;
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
  return [...new Set(problems)];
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
