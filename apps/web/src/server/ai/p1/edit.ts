import { defaultLang, type EditOp, type SiteDocument } from '@mirai/site-schema';
import { z } from 'zod';
import { SECTION_CATALOG } from '../catalog';
import {
  call,
  emptyTotals,
  interpretEditOutput,
  invalid,
  issuesOf,
  type EditOptions,
  type Outcome,
  type PipelineOptions,
} from '../pipeline';
import { factsBlock, outline, repairMessage } from '../prompts';
import { AiError, extractJson, type ChatMessage } from '../provider';
import { SCOPE_REF } from '../scope';
import { AI_TEXT } from '../user-text';
import {
  contractProblems,
  contractRepair,
  contractViolations,
  countText,
  resolveEditContract,
  resolvePageFocus,
  selectionConflict,
  typesUnderSelection,
  createText,
  expectText,
  positionText,
  type EditContract,
} from './contract';
import { FIELD_LABEL } from './edit-request';
import {
  clarifyQuestion,
  conflictQuestion,
  editIntent,
  intentProblems,
  shortPath,
  structuredIntent,
  type FieldKind,
} from './intent';

/**
 * P1 の部分修正のプロンプトの版（2026-12-22.2: the place of a section to add, and the wording and link of its parts, are written in
 * the contract given to the model. P1-C-001, P1-C-006.
 * 2026-12-22.1：文章の言語を省略したらサイトの既定の言語を示す。足すボタンの数とリンク先を
 * 契約の説明に書く。P1-C-002・004。
 * 2026-12-10.7：推論の前に「編集の契約」（変えてよいパス・変えない項目・新しい文言）を決め、
 * 変えてよい項目と新しい文言をプロンプトに示す。契約が決まらない限定した依頼は推論せずに確かめる。P1-A-004 の 4 回目。
 * .6：依頼の文を変える項目・変えない項目・新しい文言に分けた。3 回目）
 */
export const P1_EDIT_PROMPT_VERSION = 'p1-edit-2026-12-22.2';

const LOCALE_NAME = { ja: '日本語', en: '英語（English）', ko: '韓国語（한국어）' } as const;

type OpName = EditOp['op'];

/** 操作の説明（許可した操作だけをプロンプトに入れる） */
const OP_DOCS: Partial<Record<OpName, string>> = {
  update_section:
    '{"op":"update_section","pageId":"…","sectionId":"…","changes":{"props":{"heading":"…"}}}（部分変更。配列は丸ごと置き換え）',
  add_section:
    '{"op":"add_section","pageId":"…","section":{"id":"new:faq","type":"faq","props":{…}},"index":1}',
  remove_section: '{"op":"remove_section","pageId":"…","sectionId":"…"}',
  move_section: '{"op":"move_section","pageId":"…","sectionId":"…","toIndex":0}',
  set_section_layout:
    '{"op":"set_section_layout","pageId":"…","sectionId":"…","device":"mobile","layout":{"order":-1}}（スマホだけ先頭へ。hidden:true で非表示）',
  update_scene:
    '{"op":"update_scene","pageId":"…","changes":{"motion":{"rotateSpeed":3}}}（回転速度は 回/分、lighting.preset は studio|warm|cool|dramatic|daylight）',
  set_scene: '{"op":"set_scene","pageId":"…","scene":null}（3D演出の削除）',
  add_page:
    '{"op":"add_page","page":{"id":"new:cases","slug":"cases","title":"…","kind":"case","sections":[…]}}',
  update_page: '{"op":"update_page","pageId":"…","changes":{"title":"…"}}',
  remove_page: '{"op":"remove_page","pageId":"…"}',
  move_page: '{"op":"move_page","pageId":"…","toIndex":1}',
  update_theme: '{"op":"update_theme","changes":{"colors":{"primary":"#RRGGBB"}}}',
  set_navigation: '{"op":"set_navigation","items":[{"id":"…","label":"…","pageId":"…"}]}',
  update_meta: '{"op":"update_meta","changes":{"name":"…"}}',
};

interface OpRule {
  op: OpName;
  pageId?: string;
  sectionId?: string;
}

/** 契約が許すパス（変えてよい・顔ぶれ・付け外し）の対象（範囲の書き方）。範囲を狭めない契約は空 */
export function contractScopeRefs(c: EditContract): string[] {
  const refs = new Set<string>();
  for (const p of [
    ...(c.permit ?? []),
    ...c.membership.map((m) => m.path),
    ...c.presence.map((r) => r.path),
  ]) {
    if (p === 'navigation' || p.startsWith('navigation.')) refs.add('navigation');
    else if (p === 'pages[]') refs.add('pages');
    else if (p === 'theme' || p.startsWith('theme.')) refs.add('theme');
    else if (p === 'meta' || p.startsWith('meta.')) refs.add('meta');
    else {
      const m = /^pages\[([^\]]+)\](\.scene)?/.exec(p);
      if (m) refs.add(m[2] ? `scene:${m[1]}` : `page:${m[1]}`);
    }
  }
  return [...refs];
}

/**
 * 選んだ部品で使える操作の集合（P1）。スタジオで部品を選んだときにできること：
 * - 部品（section）：その部品の変更・並び・スマホの表示・削除と、同じページへの部品の追加
 * - 3D の演出（scene）：そのページの演出の変更・削除
 * - ページ（page）：そのページと中の部品・演出
 * - theme ／ navigation ／ meta ／ pages：それぞれの操作。site・指定なしはすべて
 * 変えてよい項目（allowedPaths）があるときは、項目の変更（update_section／update_scene／set_section_layout）だけ
 */
export function allowedOps(
  scope: string[] | null,
  doc: SiteDocument,
  allowedPaths: string[] | null | undefined,
): OpRule[] | null {
  if (!scope?.length || scope.includes('site')) return null;
  const secPage = new Map(doc.pages.flatMap((p) => p.sections.map((s) => [s.id, p.id] as const)));
  const rules: OpRule[] = [];
  for (const ref of scope) {
    const [kind, id] = ref.split(':') as [string, string | undefined];
    if (kind === 'section' && id) {
      const pageId = secPage.get(id);
      if (!pageId) continue;
      for (const op of [
        'update_section',
        'set_section_layout',
        'remove_section',
        'move_section',
      ] as const)
        rules.push({ op, pageId, sectionId: id });
      rules.push({ op: 'add_section', pageId });
    } else if (kind === 'scene' && id) {
      rules.push({ op: 'update_scene', pageId: id }, { op: 'set_scene', pageId: id });
    } else if (kind === 'page' && id) {
      for (const op of [
        'update_page',
        'add_section',
        'remove_section',
        'move_section',
        'update_section',
        'set_section_layout',
        'update_scene',
        'set_scene',
      ] as const)
        rules.push({ op, pageId: id });
    } else if (kind === 'theme') rules.push({ op: 'update_theme' });
    else if (kind === 'navigation') rules.push({ op: 'set_navigation' });
    else if (kind === 'meta') rules.push({ op: 'update_meta' });
    else if (kind === 'pages')
      for (const op of [
        'add_page',
        'remove_page',
        'move_page',
        'update_page',
        'set_navigation',
      ] as const)
        rules.push({ op });
  }
  if (allowedPaths?.length)
    return rules.filter((r) =>
      ['update_section', 'update_scene', 'set_section_layout'].includes(r.op),
    );
  return rules;
}

/** 操作が許可した集合に入っているか。入らない操作の問題（再依頼に使う） */
export function opProblems(ops: EditOp[], rules: OpRule[] | null): string[] {
  if (!rules) return [];
  const problems: string[] = [];
  for (const op of ops) {
    const o = op as { op: OpName; pageId?: string; sectionId?: string };
    const ok = rules.some(
      (r) =>
        r.op === o.op &&
        (!r.pageId || r.pageId === o.pageId) &&
        (!r.sectionId || r.sectionId === o.sectionId),
    );
    if (!ok)
      problems.push(
        `操作 ${o.op}${o.sectionId ? `（${o.sectionId}）` : o.pageId ? `（${o.pageId}）` : ''} は選んだ対象では使えません。使える操作：${[...new Set(rules.map((r) => r.op))].join(', ')}`,
      );
  }
  return [...new Set(problems)];
}

/** 部品・演出の値（長い本文も省略しない。対象の部品だけなので小さい） */
function sectionView(s: SiteDocument['pages'][number]['sections'][number]) {
  return { id: s.id, type: s.type, ...(s.layout ? { layout: s.layout } : {}), props: s.props };
}

function sceneView(p: SiteDocument['pages'][number]) {
  if (!p.scene) return undefined;
  const sc = p.scene;
  return {
    id: sc.id,
    preset: sc.preset,
    alt: sc.alt,
    display: sc.display,
    lighting: sc.lighting,
    motion: sc.motion,
    background: sc.background,
    camera: sc.camera,
    mobile: sc.mobile,
    steps: sc.steps?.map((s) => ({ id: s.id, caption: s.caption })),
    hotspots: sc.hotspots?.map((h) => ({ id: h.id, label: h.label, target: h.target })),
    model: sc.model ? '（3Dモデル素材あり）' : undefined,
  };
}

/**
 * 依頼に必要な最小の文脈（P1）。選んだ部品・演出・ページだけを省略なしで渡し、同じページのほかの部品は ID と種類
 * だけ（位置の判断に使う）。site・指定なしは P0 と同じ概要
 */
export function editContext(doc: SiteDocument, scope: string[] | null): unknown {
  if (!scope?.length || scope.includes('site')) return outline(doc);
  const pages = new Map<string, Record<string, unknown>>();
  const pageEntry = (p: SiteDocument['pages'][number]) => {
    let e = pages.get(p.id);
    if (!e) {
      e = {
        id: p.id,
        title: p.title,
        slug: p.slug,
        kind: p.kind,
        sections: [] as unknown[],
        otherSections: p.sections.map((s, i) => ({ id: s.id, type: s.type, index: i })),
      };
      pages.set(p.id, e);
    }
    return e;
  };
  const out: Record<string, unknown> = { meta: { name: doc.meta.name } };
  for (const ref of scope) {
    const [kind, id] = ref.split(':') as [string, string | undefined];
    if (kind === 'section' && id) {
      const p = doc.pages.find((x) => x.sections.some((s) => s.id === id));
      if (!p) continue;
      const e = pageEntry(p);
      const s = p.sections.find((x) => x.id === id)!;
      (e.sections as unknown[]).push({ ...sectionView(s), index: p.sections.indexOf(s) });
    } else if ((kind === 'scene' || kind === 'page') && id) {
      const p = doc.pages.find((x) => x.id === id);
      if (!p) continue;
      const e = pageEntry(p);
      if (p.scene) e.scene = sceneView(p);
      if (kind === 'page') {
        e.sections = p.sections.map((s, i) => ({ ...sectionView(s), index: i }));
        delete e.otherSections;
        e.description = p.description;
      }
    } else if (kind === 'theme') out.theme = doc.theme;
    else if (kind === 'navigation' || kind === 'pages') {
      out.navigation = doc.navigation.items;
      out.pageList = doc.pages.map((p) => ({
        id: p.id,
        title: p.title,
        slug: p.slug,
        kind: p.kind,
      }));
    }
  }
  for (const e of pages.values())
    if (Array.isArray(e.otherSections)) {
      const shown = new Set((e.sections as { id: string }[]).map((s) => s.id));
      e.otherSections = (e.otherSections as { id: string }[]).filter((s) => !shown.has(s.id));
    }
  out.pages = [...pages.values()];
  out.navigation ??= doc.navigation.items;
  return out;
}

/** 部品を選ばない依頼で、対象を探すための短い概要（ID・種類・見出し・ボタンの文だけ） */
export function compactOutline(doc: SiteDocument): unknown {
  const short = (v: unknown) =>
    typeof v === 'string' ? (v.length > 60 ? `${v.slice(0, 60)}…` : v) : undefined;
  return {
    pages: doc.pages.map((p) => ({
      id: p.id,
      title: p.title,
      kind: p.kind,
      ...(p.scene ? { scene: { preset: p.scene.preset, lighting: p.scene.lighting.preset } } : {}),
      sections: p.sections.map((s) => {
        const pr = s.props as Record<string, unknown>;
        const cta = (pr.primaryCta ?? pr.primary) as { label?: string } | undefined;
        return {
          id: s.id,
          type: s.type,
          ...(short(pr.heading) ? { heading: short(pr.heading) } : {}),
          ...(cta?.label ? { cta: cta.label } : {}),
        };
      }),
    })),
  };
}

const LocateOutput = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), targets: z.array(z.string().max(100)).min(1).max(8) }),
  z.object({
    status: z.literal('needs_input'),
    questions: z.array(z.string().trim().min(1).max(200)).min(1).max(3),
  }),
  z.object({ status: z.literal('refused'), reason: z.string().trim().min(1).max(300) }),
]);

function locateMessages(input: {
  instruction: string;
  doc: SiteDocument;
  responseLocale: 'ja' | 'en' | 'ko';
}): ChatMessage[] {
  return [
    {
      role: 'system',
      content: `【P1:対象】既存のWebサイトの修正の依頼を読み、変更する対象を決めます。出力は JSON だけ。
- 対象の書き方：section:<sectionId> ／ scene:<pageId>（3D演出）／ page:<pageId>（ページと中の部品）／ theme（色・書体）／ navigation ／ pages（ページの追加・削除・並べ替え）／ meta（サイト名）
- 依頼に必要な最小の対象だけを挙げる。部品の追加は、追加するページを page:<pageId> で挙げる。
- 新しいページの追加・ページの削除・並べ替えは pages を挙げる（既存のページに部品を足すことではない）。
- 「見出し」は部品の見出し。ページだけが示されたときは、そのページの先頭の部品（メインビジュアル）を section:<sectionId> で挙げる。
- 対象が判断できない・複数の解釈があるときは status "needs_input" で質問する（最大 3 件。質問は「言語」の指定に従う）。
出力形式：{"status":"ok","targets":["…"]} または {"status":"needs_input","questions":["…"]}`,
    },
    {
      role: 'user',
      content: `### 依頼
${input.instruction}

### 言語
質問（questions）：${LOCALE_NAME[input.responseLocale]}

### サイトの概要
${JSON.stringify(compactOutline(input.doc))}`,
    },
  ];
}

function focusedMessages(input: {
  instruction: string;
  scope: string[] | null;
  allowedPaths: string[] | null;
  /** 依頼で変えないように頼まれた項目 */
  keep?: FieldKind[];
  /** 依頼の新しい文言（契約で決まったもの） */
  literals?: EditContract['literals'];
  rules: OpRule[] | null;
  responseLocale: 'ja' | 'en' | 'ko';
  contentLocale: 'ja' | 'en' | 'ko';
  doc: SiteDocument;
  facts: PipelineOptions['facts'];
}): ChatMessage[] {
  const ops = input.rules
    ? [...new Set(input.rules.map((r) => r.op))]
    : (Object.keys(OP_DOCS) as OpName[]);
  const types = new Set<string>();
  const ctx = editContext(input.doc, input.scope) as {
    pages?: { sections?: { type: string }[] }[];
  };
  for (const p of ctx.pages ?? []) for (const s of p.sections ?? []) types.add(s.type);
  // 追加できるときは部品カタログをすべて、そうでなければ対象の部品の種類だけ
  const catalog = Object.entries(SECTION_CATALOG).filter(
    ([k]) => ops.includes('add_section') || ops.includes('add_page') || types.has(k),
  );
  const system = `【部分修正】あなたは既存のWebサイトを、依頼された箇所だけ修正します。対象の部品の設計データ（JSON）と依頼を読み、編集操作（ops）を返します。

規則：
- 出力は JSON だけ。前置き・説明・コードブロックは付けない。
- 価格・料金・割引・無料・導入社数・実績・受賞・シェア・No.1・満足度などは、事業情報の「確認済み」にあるものだけを書く。「未確認」や事業情報にないものは書かない（推測で補わない）。
- 電話番号・メールアドレス・所在地・会社名は事業情報にあるものだけを使う。
- 依頼に関係しない要素は変更しない。変更する要素を targets に必ず挙げる（書き方：section:<sectionId> ／ scene:<pageId> ／ page:<pageId> ／ theme ／ navigation ／ meta ／ pages）。
- 頼まれた対象の、頼まれた項目だけを変える。「見出し」は部品の見出し（update_section の props.heading）で、ページを選んで「見出し」と言われたら、そのページの先頭の部品（メインビジュアル）の見出し。ページのタイトル（update_page の title）はメニュー・タブの名前で、「ページ名」「ページのタイトル」「メニューの名前」と言われたときだけ変える。
- 「ページを追加」は add_page で新しいページを作り、set_navigation で既存の項目（名前・リンク先・並び）を変えずに末尾へ加える。既存のページに部品を足すことではない。
- 依頼の対象がどれか判断できない・複数の解釈があるときは status "needs_input" で質問する（最大 3 件）。依頼が規則に反するときは status "refused" で理由を返す。
- 既存の要素は設計データの id で指す。新しい要素の id は "new:<英小文字の名前>"。
- 「変更してよい項目」が指定されたときは、その項目だけを変える。
- 説明・確認の質問は「言語」の指定に従う。サイトの文章は「サイトの文章」の言語で自然に書く（直訳調にしない）。会社名・製品名・型番・数値・単位は原文のまま。
- 使える操作は下の一覧だけ。

使える操作（ops）：
${ops.map((o) => `- ${OP_DOCS[o] ?? o}`).join('\n')}
${catalog.length ? `部品の props：\n${catalog.map(([k, v]) => `- ${k}: ${v}`).join('\n')}\nCTA は {"label":"…","action":{"type":"page","pageId":"…"}}（type は page|url|tel|email|section）。` : ''}

出力形式：
{"status":"ok","summary":"変更の要約（1文）","targets":["…"],"ops":[…]}
または {"status":"needs_input","questions":["…"]} または {"status":"refused","reason":"…"}`;
  const user = `### 依頼
${input.instruction}

### 編集対象
${input.scope?.length ? input.scope.join(', ') : 'サイト全体（依頼に関係する箇所だけ）'}

### 変更してよい項目
${input.allowedPaths?.length ? input.allowedPaths.join(', ') : '編集対象の中すべて'}
${input.keep?.length ? `\n### 変えないように頼まれた項目\n${input.keep.map((f) => FIELD_LABEL[f].ja).join('、')}（今の値のまま残す）\n` : ''}${input.literals?.length ? `\n### 新しい文言（そのまま使う）\n${input.literals.map((l) => `${shortPath(l.path)}：「${l.values[0]}」${l.values.length > 1 ? `（または「${l.values.slice(1).join('」「')}」）` : ''}`).join('\n')}\n` : ''}
### 言語
説明（summary）・確認の質問（questions）・断る理由（reason）：${LOCALE_NAME[input.responseLocale]}
サイトの文章（見出し・本文・ボタンなど）：${LOCALE_NAME[input.contentLocale]}

### 事業情報
${factsBlock(input.facts)}

### 現在の設計
${JSON.stringify(ctx)}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/**
 * A Korean particle depends on whether the word before it ends in a consonant, and the words of a question differ. Both forms
 * stay after a word in another script
 */
export const withParticles = (question: string) =>
  question.replace(
    /([가-힣])(["”)]*)([을은이])\(([를는가])\)/g,
    (_m, last: string, close: string, after: string, open: string) =>
      `${last}${close}${(last.charCodeAt(0) - 0xac00) % 28 ? after : open}`,
  );

/**
 * P1 の部分修正：(0) 依頼の意図（ページの追加・見出し）を決定的に読み、範囲を選ばないページの追加は pages を対象にする
 * (1) 部品を選ばない依頼は、短い概要から対象を決める（1回の推論）→ (1') 対象がはっきりしなければ確かめる（推論しない）
 * → (2) 対象の部品・演出・ページだけの
 * 文脈と、その対象で使える操作の一覧で修正する → (3) P0 と同じ検証（範囲・部品の項目・人が決める操作・拡張の
 * ブロック・裏付けのない主張）に、使える操作と依頼の意図の検査を足す。利用者の選んだ範囲（scope）は変えない
 */
export interface StructuredEdit {
  /** 変える項目（allowedPaths の中） */
  modify: FieldKind[];
  /** 守る項目 */
  keep: FieldKind[];
}

export async function runEditP1(
  opts: PipelineOptions &
    EditOptions & {
      /**
       * 仕組みが作る部分修正（描画の確認の修正）の項目。依頼の文を読まずに、この項目と allowedPaths で編集の契約を決める
       * （文の言い方で契約が変わらない）。利用者の依頼（services/ai.ts）からは渡さない。範囲と項目の指定が必須
       */
      structured?: StructuredEdit;
    },
): Promise<Outcome> {
  const totals = emptyTotals();
  const maxRepairs = opts.maxRepairs ?? 1;
  const responseLocale = opts.responseLocale ?? 'ja';
  const contentLocale = opts.contentLocale ?? defaultLang(opts.doc);
  const asks = (question: string): Outcome => ({
    status: 'needs_input',
    questions: [withParticles(question)],
    totals,
  });
  if (opts.structured && !(opts.scope?.length && opts.allowedPaths?.length))
    throw new Error('仕組みの部分修正には、範囲（scope）と項目の指定（allowedPaths）が必要です');
  const read = opts.structured
    ? structuredIntent(opts.structured.modify, opts.structured.keep)
    : editIntent(opts.instruction, opts.doc);
  // 画面で選んだ部品と依頼の文の部品の種類が食い違えば、推論せずに確かめる（P1-A-004 の 7 回目）
  const mismatch = selectionConflict(read, opts.scope, opts.doc, responseLocale);
  if (mismatch) return asks(mismatch.question);
  // 利用者が部品を選んだときは、その選択が対象（依頼の文の部品の種類で、選んだ部品を否定しない）。これから足す部品の
  // 種類は対象ではないので残す（P1-C-001）
  const intent = opts.scope?.some((r) => r.startsWith('section:'))
    ? { ...read, sectionTypes: typesUnderSelection(read) }
    : read;
  let focus = opts.scope;
  // 「変える」と「変えない」の両方を頼まれた項目があれば、対象の特定の推論もせずに確かめる（P1-A-004 の 3 回目）
  const conflict = conflictQuestion(intent, {
    focus: opts.scope ?? [],
    doc: opts.doc,
    responseLocale,
  });
  if (conflict) return asks(conflict);
  // 範囲を選ばないページの追加は、対象の特定の推論をせずに pages を対象にする（既存のページに部品を足す取り違えを防ぐ。P1-A-004）
  if ((!focus?.length || focus.includes('site')) && intent.addPage) focus = ['pages'];
  if (!focus?.length || focus.includes('site')) {
    const msgs = locateMessages({ instruction: opts.instruction, doc: opts.doc, responseLocale });
    const locOpts = { ...opts, maxTokens: Math.min(opts.maxTokens, 400) };
    let located: string[] | null = null;
    let problems: string[] = [];
    for (let attempt = 0; attempt <= maxRepairs && !located; attempt++) {
      const text = await call(locOpts, msgs, 'site_locate', totals);
      msgs.push({ role: 'assistant', content: text });
      let parsed;
      try {
        parsed = LocateOutput.safeParse(extractJson(text));
      } catch {
        problems = ['JSON として読めません'];
        msgs.push(repairMessage(problems));
        continue;
      }
      if (!parsed.success) {
        problems = issuesOf(parsed.error);
        msgs.push(repairMessage(problems));
        continue;
      }
      if (parsed.data.status === 'needs_input')
        return { status: 'needs_input', questions: parsed.data.questions, totals };
      if (parsed.data.status === 'refused')
        return { status: 'refused', reason: parsed.data.reason, totals };
      const targets = [...new Set(parsed.data.targets.map((t) => normalizeRef(t, opts.doc)))];
      const ok = (t: string) => SCOPE_REF.test(t) && refExists(opts.doc, t);
      const good = targets.filter(ok);
      // サイトにある対象が 1 つでもあれば、それだけを使う（ないもの（「cta」など）は落とす。E07）。対象は修正の文脈と
      // 使える操作を絞るだけなので、落としても変えてよい範囲は広がらない。すべてないときだけ再依頼する
      if (!good.length) {
        problems = targets.map(
          (t) => `対象「${t}」はサイトにありません。概要の id を使ってください`,
        );
        msgs.push(repairMessage(problems));
        continue;
      }
      located = good;
    }
    if (!located) throw invalid(problems, totals);
    focus = located;
  }
  // 依頼の文で名指ししたページ（P1-A-004 の 7 回目）：対象の特定の推論の結果は候補で、許可ではない。名指ししたページの
  // 外を指していれば、名指ししたページに置き換える。名指しが決まらない・画面で選んだ範囲と食い違うときは確かめる。
  // 節ごとの依頼では、節ごとに名指ししたページで絞り直すので、絞る前の対象を契約に渡す（8 回目）
  const unnarrowed = focus;
  const pageFocus = resolvePageFocus(intent, {
    userScope: opts.scope,
    focus,
    doc: opts.doc,
    responseLocale,
  });
  if ('question' in pageFocus) return asks(pageFocus.question);
  focus = pageFocus.focus ?? focus;
  // 対象がはっきりしない（ページを追加できない範囲でのページの追加・見出しの候補が複数）ときは、推論せずに確かめる
  const question = clarifyQuestion(intent, {
    userScope: opts.scope,
    allowedPaths: opts.allowedPaths,
    focus,
    doc: opts.doc,
    responseLocale,
  });
  if (question) return asks(question);
  // 編集の契約（P1-A-004 の 4 回目）：変えてよいパス・変えない項目・新しい文言を、推論の前に依頼の文・利用者の範囲・
  // 変えてよい項目・文書から決める。限定した依頼で決まらなければ、推論せずに確かめる（版を作らない）。契約はモデルの
  // 出力・直しで広げない。部品が 1 つに決まれば、その部品の項目だけを文脈・使える操作にする
  const resolved = resolveEditContract(intent, {
    userScope: opts.scope,
    allowedPaths: opts.allowedPaths,
    focus,
    located: unnarrowed,
    doc: opts.doc,
    responseLocale,
    contentLocale,
  });
  if ('question' in resolved) return asks(resolved.question);
  const contract = resolved.contract;
  const single = contract.kind === 'fields' ? contract.target : null;
  if (single) focus = [`section:${single.sectionId}`];
  // 利用者が範囲を選ばなかったときの対象の特定の推論の結果は候補（P1-A-004 の 7 回目）。依頼の文から決めた契約が、
  // 候補の外（「トップへの項目と製品ページへの項目をメニューに足して」のメニュー）を許していれば、その対象の操作も使える
  // ようにする（9 回目：候補がトップを指すと、契約が許したメニューの追加を、使えない操作として止めていた）。変えてよい範囲は
  // 契約のまま（操作を当てた後の文書を契約と照らす）で、広がらない。The scope "site" is the same as no selection
  else if ((!opts.scope?.length || opts.scope.includes('site')) && focus?.length) {
    const extra = contractScopeRefs(contract).filter((r) => !focus!.includes(r));
    if (extra.length) focus = [...focus, ...extra];
  }
  // 部品が 1 つに決まれば、その部品の書き換え（並び・表示の葉を許した契約では、その部品の端末ごとの並び・表示も）だけ
  const rules = single
    ? [
        { op: 'update_section' as const, pageId: single.pageId, sectionId: single.sectionId },
        ...((contract.permit ?? []).some((p) => /\.layout(?:\.|$)/.test(p))
          ? [
              {
                op: 'set_section_layout' as const,
                pageId: single.pageId,
                sectionId: single.sectionId,
              },
            ]
          : []),
      ]
    : allowedOps(focus, opts.doc, opts.allowedPaths);
  const messages = focusedMessages({
    instruction: opts.instruction,
    scope: focus,
    allowedPaths: permitText(contract) ?? opts.allowedPaths ?? null,
    keep: intent.keep,
    literals: contract.literals,
    rules,
    responseLocale,
    contentLocale,
    doc: opts.doc,
    facts: opts.facts,
  });
  let problems: string[] = [];
  let lastScopeIssue: string[] | null = null;
  // 何も変わらない出力（今と同じ値の書き直し）。成功の要約を付けずに「変更なし」として返す候補（F20）
  let noop: Outcome | null = null;
  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    const text = await call(opts, messages, 'site_edit', totals);
    messages.push({ role: 'assistant', content: text });
    let raw: unknown;
    try {
      raw = extractJson(text);
    } catch {
      problems = ['JSON として読めません'];
      messages.push(repairMessage(problems));
      continue;
    }
    // 対象・操作の書き方の揺れ（theme:… ・山かっこ・種類のない id・ページの id の取り違え）は、決定的に直せるものだけを
    // 直してから検証する（P0 と共有する検証は変えない）
    raw = normalizeEditOutput(raw, opts.doc);
    // 利用者の選んだ範囲（opts.scope）で P0 と同じ検証をし、P1 の使える操作・依頼の意図（ページの追加・見出し）・
    // 編集の契約を足して確かめる（P1-A-004）
    const r = interpretEditOutput(raw, opts, (ops) => [
      ...opProblems(ops, rules),
      ...intentProblems(intent, ops, opts.doc),
      ...contractProblems(contract, ops, opts.doc),
    ]);
    if ('problems' in r) {
      problems = r.problems;
      lastScopeIssue = r.scope ?? null;
      messages.push(repairMessage(problems));
      continue;
    }
    // 保存・提案の前の最後の確かめ：操作を当てた実際の文書の変化を、契約と照らす（モデルの宣言した対象・直しの出力で
    // 契約は広がらない）。外れていれば直させ、直らなければ保存しない（対象外の変更として失敗）
    if (r.status === 'applied') {
      const issues = contractViolations(contract, opts.doc, r.document);
      if (issues.length) {
        problems = contractRepair(contract, issues);
        lastScopeIssue = issues.map((i) => shortPath(i.path));
        messages.push(repairMessage(problems));
        continue;
      }
    }
    // 何も変わらない出力は成功として扱わない（F20。開発用の E01・E12 の手元の実モデル：今と同じ値を書き直して
    // 「変更しました」と要約した）。一度だけ、依頼に合う変更か確認の質問を求める。直しの後も変わらなければ、要約を
    // 「変更なし」にして返す（版は作らず、ジョブが「変更はありませんでした」を添える。翻訳版では従来どおり断る）
    if (r.status === 'applied' && !r.changes.length) {
      const first = !noop;
      noop = { ...r, summary: AI_TEXT.noChangeSummary[responseLocale], totals } as Outcome;
      if (first && attempt < maxRepairs) {
        messages.push(repairMessage([NO_CHANGE_PROBLEM]));
        continue;
      }
      return noop;
    }
    return { ...r, totals } as Outcome;
  }
  // 変更なしの後の直しが形式の誤りなどで終わったら、先の「変更なし」を返す（保存するものはない）
  if (noop) return noop;
  if (lastScopeIssue)
    throw new AiError(
      'ai_out_of_scope',
      '依頼の対象外の箇所まで変更しようとしたため、変更を保存しませんでした',
      false,
      { problems, outOfScope: lastScopeIssue },
      totals,
    );
  throw invalid(problems, totals);
}

/**
 * プロンプトの「変更してよい項目」：部品が 1 つに決まれば部品の中のパス（props.heading）、そうでなければ文書の中の
 * 場所（section:…・page:….scene・theme）と、追加・削除・並べ替えの向き。範囲を狭めない契約は null
 */
function permitText(contract: EditContract): string[] | null {
  if (contract.permit === null) return null;
  const presence = contract.presence.map(
    (r) =>
      `${contract.kind === 'fields' ? r.path.replace(/^pages\[[^\]]+\]\.sections\[[^\]]+\]\./, '') : shortPath(r.path)}（${r.mode === 'remove' ? '削除だけ（unset で消す。残すなら元のまま）' : `追加だけ（今はない。今あるものは変えない）${countText(r.count)}`}）`,
  );
  // 値・位置の決まり（P1-A-004 の 7 回目）：決まった値・向き・位置を、変えてよい項目と一緒に示す
  const values = contract.values.map(
    (v) =>
      `${[v.path, ...(v.others ?? [])].map((p) => (contract.kind === 'fields' ? p.replace(/^pages\[[^\]]+\]\.sections\[[^\]]+\]\./, '') : shortPath(p))).join(' か ')} は${expectText(v.expect)}`,
  );
  const positions = contract.positions.map(positionText);
  if (contract.kind === 'fields')
    return [
      ...contract.permit.map((p) => p.replace(/^pages\[[^\]]+\]\.sections\[[^\]]+\]\./, '')),
      ...presence,
      ...values,
    ];
  const mode = { add: '追加だけ', remove: '削除だけ', reorder: '並べ替えだけ' } as const;
  return [
    ...contract.permit.map(shortPath),
    ...contract.membership.map(
      (m) =>
        `${shortPath(m.path)}（${mode[m.mode]}${m.ids ? `：${m.mode === 'reorder' ? '動かせるのは ' : ''}${m.ids.join(', ')}${m.mode === 'reorder' ? '。ほかの部品の相対の順は変えない' : ''}` : ''}${m.create ? `。${createText(m.create)}` : ''}）`,
    ),
    ...presence,
    ...values,
    ...positions,
  ];
}

const NO_CHANGE_PROBLEM =
  '出力の操作では、サイトの内容が何も変わりません（今と同じ値の書き直しです）。依頼に合う変更を ops に書くか、何をどう変えるかはっきりしなければ status "needs_input" で質問してください';

/** サイトに 1 つだけの対象（theme・navigation・meta・pages・site）に付いた余計な id を落とす */
const SINGLE_REFS = ['theme', 'navigation', 'meta', 'pages', 'site'];

/**
 * 対象の書き方の揺れを直す（決定的。対象の特定と修正の出力の両方）。小さなモデルは「theme:studio」のように id のない対象にも id を
 * 付けたり、書き方の例の「page:<pageId>」の山かっこを写したりする（P1 の開発用の課題 E01〜E04 の手元の実モデルの
 * 評価で見つけた）。対象の種類・id の文字は変えない（推測で別の対象に当てない）
 */
export function normalizeRef(ref: string, doc?: SiteDocument, added?: AddedIds): string {
  const [kind = '', ...rest] = ref.trim().split(':');
  // 種類のない id（「sec_hero000001」）は、サイトにある部品・ページの id のときだけ種類を補う（F19。手元の実モデルの
  // 開発用の E06 で見つけた）。部品の id は 1 つの部品だけを指す。ページの id は page（中の部品と演出を含む）とし、
  // 利用者の選んだ範囲・使える操作の検査はそのまま効く。サイトにない文字はそのまま返す（検証で再依頼になる）
  // 同じ出力で追加する部品・ページの id（E08：新しい「よくある質問」の部品の id を種類なしで返した）も同じく補う
  if (!rest.length) {
    if (doc && !SINGLE_REFS.includes(kind)) {
      if (doc.pages.some((p) => p.sections.some((s) => s.id === kind)) || added?.sections.has(kind))
        return `section:${kind}`;
      if (doc.pages.some((p) => p.id === kind) || added?.pages.has(kind)) return `page:${kind}`;
    }
    return kind;
  }
  if (SINGLE_REFS.includes(kind)) return kind;
  return `${kind}:${rest.join(':').replace(/^[\s<"'`]+|[\s>"'`]+$/g, '')}`;
}

/**
 * 修正の出力（未検証）の書き方の揺れを決定的に直す（F12・F19・F21）。推測で別の対象に当てない：
 * - targets：normalizeRef で直し、書き方の正しい対象が 1 つでもあれば、正しくないもの（「scene」だけなど）を落とす
 *   （宣言した対象を狭めるだけで、変えてよい範囲は広がらない。変えた箇所が宣言・利用者の範囲の外なら従来どおり再依頼）
 * - ops の pageId：サイトにないページの id（部品の id・3D の id を書いた取り違え。E02・DE14）のときだけ、同じ操作の
 *   部品の id、または 3D の id から一意に決まるページに直す。サイトにあるページの id はそのまま（違えば検証で再依頼）
 */
export function normalizeEditOutput(raw: unknown, doc: SiteDocument): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const out = { ...(raw as Record<string, unknown>) };
  const added = addedIds(out.ops);
  if (Array.isArray(out.targets)) {
    const targets = out.targets.map((t) =>
      typeof t === 'string' ? normalizeRef(t, doc, added) : t,
    );
    const valid = targets.filter((t) => typeof t === 'string' && SCOPE_REF.test(t));
    out.targets = valid.length ? valid : targets;
  }
  if (Array.isArray(out.ops)) {
    const pages = new Set([...doc.pages.map((p) => p.id), ...added.pages]);
    const pageOfSection = new Map(
      doc.pages.flatMap((p) => p.sections.map((x) => [x.id, p.id] as const)),
    );
    const pageOfScene = new Map(
      doc.pages.flatMap((p) => (p.scene ? [[p.scene.id, p.id] as const] : [])),
    );
    out.ops = out.ops.map((o: unknown) => {
      if (!o || typeof o !== 'object') return o;
      const op = o as { pageId?: unknown; sectionId?: unknown };
      if (typeof op.pageId !== 'string' || pages.has(op.pageId)) return o;
      const fixed =
        (typeof op.sectionId === 'string' && pageOfSection.get(op.sectionId)) ||
        pageOfSection.get(op.pageId) ||
        pageOfScene.get(op.pageId);
      return fixed ? { ...op, pageId: fixed } : o;
    });
  }
  return out;
}

export interface AddedIds {
  sections: Set<string>;
  pages: Set<string>;
}

/** モデルの出力（未検証）の add_section・add_page が追加する部品・ページの id。形が違う値は無視する */
export function addedIds(ops: unknown): AddedIds {
  const out: AddedIds = { sections: new Set(), pages: new Set() };
  if (!Array.isArray(ops)) return out;
  const idOf = (v: unknown) =>
    v && typeof v === 'object' && typeof (v as { id?: unknown }).id === 'string'
      ? (v as { id: string }).id
      : null;
  for (const o of ops) {
    if (!o || typeof o !== 'object') continue;
    const { op, section, page } = o as { op?: unknown; section?: unknown; page?: unknown };
    const sid = op === 'add_section' ? idOf(section) : null;
    if (sid) out.sections.add(sid);
    const pid = op === 'add_page' ? idOf(page) : null;
    if (pid) {
      out.pages.add(pid);
      const secs = (page as { sections?: unknown }).sections;
      if (Array.isArray(secs))
        for (const x of secs) {
          const id = idOf(x);
          if (id) out.sections.add(id);
        }
    }
  }
  return out;
}

function refExists(doc: SiteDocument, ref: string): boolean {
  const [kind, id] = ref.split(':') as [string, string | undefined];
  if (!id) return SINGLE_REFS.includes(kind);
  if (kind === 'section') return doc.pages.some((p) => p.sections.some((s) => s.id === id));
  return doc.pages.some((p) => p.id === id);
}
