import {
  applyOps,
  changedLeafPaths,
  pathAllowed,
  translatableFields,
  type EditOp,
  type SiteDocument,
} from '@mirai/site-schema';
import {
  familyDetail,
  FIELD_LABEL,
  SECTION_WORDS,
  type Device,
  type FamilyWithDetail,
  type FieldKind,
  type LayoutAspect,
  type Literal,
} from './edit-request';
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
 * 6 回目から、許可は「対象（部品の id）× 項目の葉のパス × 端末 × 操作の向き（書き換え・追加だけ・削除だけ・並べ替え）×
 * 並びの制約（動かせる部品）× 守る値 × 新しい文言」の組み合わせで表す：
 *
 * - 端末を名指しした依頼（スマホだけ・desktop only）は、その端末の葉（`…layout.mobile.order`・`…scene.mobile`）だけ。
 *   端末ごとに分けられない変更（文言・色・部品の追加や削除・共通の並び）は、推論の前に確かめる
 * - 対象を決めた移動（メインビジュアルだけ動かす）は、並べ替えに動かせる部品の id を付け、ほかの部品の相対の順を守る
 * - 項目の削除・追加（ボタンの文言を消す）と、ボタンそのものの削除・追加を分ける。削除は「消えた」ことだけ、追加は「なかった
 *   ものを足した」ことだけを許し（presence）、親の項目全体の書き換えで代えない。部品の型で表せない削除（ボタンの文言は
 *   必須）は確かめる
 * - 限定（だけ・only）と「ほかの項目すべて」を同時に頼んだ依頼は、推論の前に確かめる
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
const isCta = (f: FieldKind) => f === 'ctaLabel' || f === 'ctaAction';
const BOTH_DEVICES: Device[] = ['mobile', 'desktop'];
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
  /**
   * 同じ文言を入れてよいほかのパス（広い依頼で、同じ項目が複数の部品にあるとき。P1-A-004 の 6 回目）。path と合わせた
   * どれか 1 つが新しい文言になっていること（文言を落とした出力を成功にしない）
   */
  others?: string[];
}

/**
 * 項目・ボタンそのものの付け外し（P1-A-004 の 6 回目）。remove：あった値を消すことだけ（消した後は値がない・空の文字。
 * 残すなら元のまま。部品ごと消えた値も消えたとみなす）。add：なかった値を足すことだけ（今ある値は変えない）
 */
export interface Presence {
  path: string;
  mode: 'add' | 'remove';
}

/**
 * 守る値（P1-A-004 の 5 回目）。推論の前に、変えないように頼まれた項目・部品を、文書の具体的なパス（部分木）と元の値に
 * 決める。保存・提案の前に、操作を当てた後の文書で同じパスの値が同じかを確かめる（変わった葉のパスの分類だけに頼らない：
 * 部品・ページの削除、親の置き換え、並びの変更で消えた値も見つける）
 */
export interface Guard {
  /** 文書全体の表記のパス（値か部分木） */
  path: string;
  /** 守る項目（部品の単位で守るときは section） */
  field: FieldKind | 'section';
  /** 元の値（キーの順によらない JSON。値がなければ null） */
  value: string | null;
}

/** 守る値の訳（言語別の訳の項目。守る項目の訳も変えさせない） */
export interface TranslationGuard {
  lang: string;
  key: string;
  value: string | null;
}

/** 並びを守る（残った要素の相対の順が同じ） */
export interface OrderGuard {
  path: string;
  ids: string[];
}

export interface EditContract {
  /** fields：決まった 1 つの部品の項目だけ／paths：決まったパス（複数の部品・3D・色など）／open：範囲を狭めない */
  kind: 'fields' | 'paths' | 'open';
  /** 限定した依頼（だけ・only・変えない指示・ほかは変えない・変えてよい項目の指定） */
  restricted: boolean;
  permit: string[] | null;
  membership: Membership[];
  /** 項目・ボタンそのものの付け外し（permit の外の、追加だけ・削除だけの許可） */
  presence: Presence[];
  /** 依頼が名指しした端末（空は端末を限定しない）。permit はこの端末の葉だけ */
  devices: Device[];
  /** 変えないように頼まれた項目（文書全体） */
  protect: FieldKind[];
  /** 変えないように頼まれた部品（「特長はそのまま」） */
  protectSections: string[];
  /** 守る値（変えないように頼まれた項目・部品の、文書の具体的なパスと元の値） */
  guards: Guard[];
  /** 守る並び（「並びは変えない」） */
  orderGuards: OrderGuard[];
  /** 守る項目の、ほかの言語の訳 */
  translationGuards: TranslationGuard[];
  /** 守る値のある部品：消さない・隠さない（文書全体の表記の部品のパス） */
  visible: string[];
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
    intent.exclusiveCue ||
    !!allowed;
  // 限定の言葉（だけ・only・만）のある依頼：変える項目が決まらなければ、全体の変更でも確かめる
  const exclusiveRequest =
    intent.exclusive.length > 0 || intent.exclusiveSections.length > 0 || intent.exclusiveCue;
  const protectSections = doc.pages.flatMap((p) =>
    p.sections.filter((s) => intent.keepSections.includes(s.type as never)).map((s) => s.id),
  );
  // 変えるとも変えないとも読めない節で名指しした部品（変えてよい範囲に入るなら確かめる）
  const unclearSections = doc.pages.flatMap((p) =>
    p.sections.filter((s) => intent.unresolvedSections.includes(s.type as never)).map((s) => s.id),
  );
  // 守る値：変えないように頼まれた項目・部品を、推論の前に文書の具体的なパスと値に決める。決められない項目（価格など、
  // 文書に場所のない項目）は確かめる（守れない約束で推論しない）
  const guarded = protectGuards(doc, intent.keep, protectSections);
  if ('unsupported' in guarded)
    return ask('protect_unsupported', {
      ja: `依頼では${labels(guarded.unsupported, 'ja')}を変えないように書かれていますが、このサイトでは${labels(guarded.unsupported, 'ja')}の場所が決まらないため、変えないことを確かめられません。変えない項目を部品の名前・今の文言で書くか、その指示を外して、もう一度依頼してください。`,
      en: `The request says to keep the ${labels(guarded.unsupported, 'en')} unchanged, but there's no ${labels(guarded.unsupported, 'en')} field on this site to protect. Name what to keep by section or current wording, or remove that part, and ask again.`,
      ko: `요청에는 ${labels(guarded.unsupported, 'ko')}을(를) 바꾸지 말라고 되어 있지만, 이 사이트에서는 ${labels(guarded.unsupported, 'ko')}의 위치를 정할 수 없어 지킬 수 없습니다. 그대로 둘 것을 섹션 이름이나 현재 문구로 적거나 그 지시를 빼고 다시 요청해 주세요.`,
    });
  // 端末（P1-A-004 の 6 回目）：変える節の端末。「PC はそのまま」だけなら、もう一方の端末だけを変える依頼。食い違う
  // （同じ端末を変える・変えない）・両方を変えない依頼は確かめる
  const keepDev = intent.keepDevices;
  if (intent.devices.some((d) => keepDev.includes(d)) || keepDev.length === 2)
    return ask('device_conflict', {
      ja: 'スマホ・PC のどちらの表示を変えるのか、読み取れませんでした（同じ端末を変える・変えないの両方が書かれています）。変える端末を書いて、もう一度依頼してください。',
      en: "It isn't clear whether the mobile or the desktop view should change (the request both changes and keeps the same device). Say which device to change and ask again.",
      ko: '모바일과 PC 중 어느 화면을 바꿀지 알 수 없습니다(같은 기기를 바꾸라는 지시와 그대로 두라는 지시가 함께 있습니다). 바꿀 기기를 적어서 다시 요청해 주세요.',
    });
  const devices: Device[] = intent.devices.length
    ? BOTH_DEVICES.filter((d) => intent.devices.includes(d))
    : keepDev.length
      ? BOTH_DEVICES.filter((d) => !keepDev.includes(d))
      : [];
  const oneDevice = devices.length === 1 ? devices[0]! : null;
  const base = {
    restricted,
    devices,
    protect: intent.keep,
    protectSections,
    guards: guarded.guards,
    orderGuards: guarded.order,
    translationGuards: guarded.translations,
    visible: guarded.visible,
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

  // 1b. 限定（だけ・only）と「ほかの項目すべて」を同時に頼んだ依頼（「見出しだけ … ほかの項目もすべて」）：どちらの範囲で
  //     変えるか決まらない。広い契約（ほかの項目も変えてよい）にも、限定の契約にもせずに確かめる（P1-A-004 の 6 回目）
  if (exclusiveRequest && intent.broadOther) {
    const only = intent.exclusive.length ? intent.exclusive : null;
    return ask('exclusive_broad_conflict', {
      ja: `依頼では${only ? `${labels(only, 'ja')}だけ` : '一部だけ'}を変えるように書かれていますが、ほかの項目もすべて変えるようにも書かれています。${only ? labels(only, 'ja') : '名指しした箇所'}だけを変えますか、それとも全体を変えますか？ どちらかに決めて、もう一度依頼してください。`,
      en: `The request says to change only ${only ? `the ${labels(only, 'en')}` : 'part of the page'}, but also to change all other fields. Should only ${only ? `the ${labels(only, 'en')}` : 'the named part'} change, or everything? Choose one and ask again.`,
      ko: `요청에는 ${only ? `${labels(only, 'ko')}만` : '일부만'} 바꾸라고 되어 있지만 나머지 항목도 모두 바꾸라고 되어 있습니다. ${only ? labels(only, 'ko') : '지정한 부분'}만 바꿀까요, 전체를 바꿀까요? 하나를 정해서 다시 요청해 주세요.`,
    });
  }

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

  // 新しい文言の区切りが 2 通りに読めるとき（「to Design and Color」）：限定（only・ほかは変えない）で 2 つ目の読み方
  // （Color を別に変える）が依頼と食い違い、後ろの言葉が冠詞のない言葉なら、文言は全体（1 つ）に決まる。それ以外は
  // 確かめる（違う文言を成功にしない。P1-A-004 の 5 回目）
  const literals: Literal[] = [];
  for (const l of intent.literals) {
    if (l.values.length < 2) {
      literals.push(l);
      continue;
    }
    const [full, short] = [l.values[0]!, l.values[l.values.length - 1]!];
    const tail = full.slice(short.length);
    const single =
      ((l.field && intent.exclusive.includes(l.field)) || intent.protectRest) &&
      !/\b(?:the|its|our|their|this|a|an)\b/i.test(tail);
    if (!single)
      return ask('ambiguous_literal', {
        ja: `新しい文言が「${full}」なのか、「${short}」にして「${tail.replace(/^\s*(?:and|&|plus)\s+/i, '')}」も別に変えるのか、読み取れませんでした。`,
        en: `It isn't clear whether the new wording is "${full}", or "${short}" with the ${tail.replace(/^\s*(?:and|&|plus)\s+/i, '')} changed separately.`,
        ko: `새 문구가 "${full}"인지, "${short}"로 하고 "${tail.replace(/^\s*(?:and|&|plus)\s+/i, '')}"도 따로 바꾸는지 알 수 없습니다.`,
      });
    literals.push({ ...l, values: [full] });
  }

  const comps = focusComponents(input.focus, doc);
  const pages = focusPages(input.focus, doc);
  const userBases = scopeBases(input.userScope, doc);
  let permit: string[] = [];
  const membership: Membership[] = [];
  let presence: Presence[] = [];
  let target: EditContract['target'] = null;

  // 3. ページの追加：新しいページとメニューの末尾の項目だけ（既存のページ・メニューの項目は変えない）
  if (intent.addPage && oneDevice) return ask('device_unrepresentable', deviceQuestion(oneDevice));
  if (intent.addPage) {
    if (allowed)
      return ask('add_page_allowed_paths', {
        ja: '変えてよい項目を指定した依頼では、新しいページを追加できません。項目の指定を外して、もう一度依頼してください。',
        en: "A new page can't be added when the fields to change are specified. Clear the field selection and ask again.",
        ko: '바꿀 항목을 지정한 요청에서는 새 페이지를 추가할 수 없습니다. 항목 지정을 해제하고 다시 요청해 주세요.',
      });
    return {
      contract: deepFreeze({
        ...base,
        kind: 'paths',
        permit: [],
        membership: [
          { path: 'pages[]', mode: 'add' },
          { path: 'navigation.items[]', mode: 'add' },
        ],
        presence: [],
        literals: [],
        target: null,
        current: {},
      }),
    };
  }

  // 4. 名指しした部品（部品の種類・今の文言）で、範囲の中の部品を絞る。変える節で名指しした部品の種類が選んだ範囲に
  //    なければ、ほかの部品で代えずに確かめる（「メインビジュアルだけ動かして」で問い合わせのページのフォームを動かさない。
  //    P1-A-004 の 6 回目）
  const namedTypes = intent.sectionTypes.filter((t) => !intent.unresolvedSections.includes(t));
  // （部品を足すだけの依頼の部品の種類は、これから足す部品なので数えない。足す・動かすなどを併せた依頼は確かめる）
  const addOnly = intent.structure.length > 0 && intent.structure.every((s) => s === 'add');
  const missingTypes = addOnly
    ? []
    : namedTypes.filter((t) => !comps.some((c) => c.section.type === t));
  if (missingTypes.length && comps.length)
    return ask('section_not_found', missingSectionQuestion(missingTypes, input.focus ?? [], doc));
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
    // 項目の操作の向き（P1-A-004 の 6 回目）：書き換え・削除・追加を分ける。ボタンは、ボタンだけの言い方（ボタンそのもの）
    // と、文言・リンク先の言い方（項目）を分ける。ボタンの追加と削除を両方頼んだ依頼は、どちらか決まらないので確かめる
    const ctaKinds = new Set(
      [
        ...(intent.fieldOps.cta ?? []),
        ...(intent.fieldOps.ctaLabel ?? []),
        ...(intent.fieldOps.ctaAction ?? []),
      ].filter((k) => k === 'add' || k === 'remove'),
    );
    if (text.some(isCta) && ctaKinds.size > 1)
      return ask('cta_conflict', {
        ja: 'ボタンを追加するのか削除するのか、読み取れませんでした。どちらかを書いて、もう一度依頼してください（今のボタンの文言やリンク先を変えるなら「ボタンの文言を「…」に変えて」のように書いてください）。',
        en: 'It isn\'t clear whether a button should be added or removed. Say which, and ask again (to change the current button, say for example: Change the button label to "…").',
        ko: '버튼을 추가할지 삭제할지 알 수 없습니다. 하나를 적어서 다시 요청해 주세요(지금 버튼의 문구나 링크를 바꾸려면 예를 들어 버튼 문구를 "…"로 바꿔 주세요라고 적어 주세요).',
      });
    const ctaKind = ctaKinds.has('remove') ? 'remove' : ctaKinds.has('add') ? 'add' : 'update';
    // ボタンそのもの：削除は、ボタンだけの言い方で文言・リンク先の言い方がないとき（「ボタンのリンクを消して」は項目の
    // 削除）。追加は、ボタンだけの言い方を追加の節で使ったとき（「製品ページへリンクするボタンを追加」のリンクは、足す
    // ボタンの説明。今あるボタンの書き換えにしない）
    const ctaWhole =
      ctaKind === 'add'
        ? (intent.fieldOps.cta ?? []).includes('add')
        : 'cta' in intent.fieldOps &&
          !('ctaLabel' in intent.fieldOps) &&
          !('ctaAction' in intent.fieldOps);
    const removing = (f: FieldKind) =>
      isCta(f) ? ctaKind === 'remove' : (intent.fieldOps[f] ?? []).includes('remove');
    /** 項目 f の、部品 c の中の許可（書き換えのパスと、付け外しのパス。どちらも props からの相対） */
    const grantOf = (f: FieldKind, c: Comp): { paths: string[]; presence: Presence[] } => {
      const existing = ctaObjectsPresent(c.section);
      if (isCta(f) && ctaKind === 'remove' && ctaWhole)
        return {
          paths: [],
          presence: existing.map((k) => ({ path: `props.${k}`, mode: 'remove' })),
        };
      if (isCta(f) && ctaKind === 'add' && (ctaWhole || !existing.length))
        return {
          paths: [],
          presence: ctaAddable(input.doc, c).map((k) => ({ path: `props.${k}`, mode: 'add' })),
        };
      if (removing(f))
        return {
          paths: [],
          presence: pathsOf(f, c).map((p) => ({ path: p, mode: 'remove' })),
        };
      return { paths: pathsOf(f, c), presence: [] };
    };
    const granted = (f: FieldKind, c: Comp) => {
      const g = grantOf(f, c);
      return g.paths.length + g.presence.length > 0;
    };
    let chosen: Comp[];
    if (intent.broad) chosen = named.list.filter((c) => text.some((f) => granted(f, c)));
    else {
      const has = (c: Comp) => text.every((f) => granted(f, c) || subsumed(f, c));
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
      // ボタンが 2 つ（主・副）ある部品では、どちらか確かめる（変えてよい項目でボタンを指定したときは、その指定で決まる。
      // 追加は、ない方のボタンを足すだけなので確かめない）
      for (const f of text.filter(isCta)) {
        const g = grantOf(f, cands[0]!);
        const several = ctaKind === 'add' ? 0 : g.paths.length + g.presence.length;
        if (!allowed && several > 1)
          return ask('ambiguous_cta', whichButtonQuestion(cands[0]!.section));
      }
      target = { pageId: cands[0]!.page.id, sectionId: cands[0]!.section.id };
    }
    // 本文の部品の本文を消す依頼（「「私たちについて」の本文を削除して」）：その部品（本文の部品）を消してもよい。
    // ボタン・見出しを消す依頼では部品を消させない
    const chosenSection = chosen.length === 1 ? chosen[0]!.section : null;
    const removesTextSection =
      intent.structure.includes('remove') &&
      !!target &&
      chosenSection?.type === 'text' &&
      text.includes('body') &&
      text.every((f) => f === 'body' || f === 'heading');
    for (const c of chosen)
      for (const f of text) {
        const g = grantOf(f, c);
        for (const p of g.paths) permit.push(`${sectionBase(c)}.${p}`);
        for (const r of g.presence) {
          // 削除：部品の型で表せない削除（必須の項目：ボタンの文言・リンク先、メインビジュアルの見出し、CTA の部品の
          // 主ボタン）は確かめる（ほかの項目・親の項目全体の書き換えで代えない）。本文の部品の本文は、部品ごとの削除で表せる
          if (r.mode === 'remove' && !removable(input.doc, c, r.path) && !removesTextSection)
            return ask('field_required', requiredQuestion(f, ctaWhole && isCta(f)));
          presence.push({ path: `${sectionBase(c)}.${r.path}`, mode: r.mode });
        }
      }
    if (removesTextSection && target)
      membership.push({
        path: `pages[${target.pageId}].sections[]`,
        mode: 'remove',
        ids: [target.sectionId],
      });
  }

  // 6. 文言でない項目（3D・色・並び・項目・画像・フォーム・ページのタイトル・メニュー）
  for (const f of families) {
    const got = familyPaths(f, intent, named, pages, doc, itemsComp, restricted, devices);
    if ('question' in got) return ask(got.reason, got.question);
    permit.push(...got.permit);
    membership.push(...got.membership);
  }

  // 7. 項目を名指ししない、追加・削除・移動・非表示（部品の単位）
  if (!intent.modify.length && intent.structural && !intent.broad) {
    const got = structurePaths(intent, named, pages, devices);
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

  // 8b. 端末を名指しした依頼（P1-A-004 の 6 回目）：許可をその端末の葉に絞る。端末ごとに分けられない変更（文言・色・
  //     項目・部品の追加や削除・共通の並び・ボタンの付け外し）が残れば、推論せずに確かめる（もう一方の端末も変わるため）
  if (oneDevice && (permit.length || membership.length || presence.length)) {
    if (membership.length || presence.length)
      return ask('device_unrepresentable', deviceQuestion(oneDevice));
    const narrowed = narrowToDevice(permit, oneDevice);
    if ('lost' in narrowed)
      return ask('device_unrepresentable', deviceQuestion(oneDevice, narrowed.lost));
    permit = narrowed.permit;
  }

  const resolved = permit.length > 0 || membership.length > 0 || presence.length > 0;
  // 9. 範囲を狭めない依頼：項目も部品の単位の変更も名指ししない、または本当に広い依頼（限定しない・ほかは変えないと
  //    言わない）。限定した依頼で決まらなければ確かめる
  if (!resolved) {
    if (allowed) {
      permit = [];
    } else if (exclusiveRequest && !intent.unresolved.length)
      // 限定の言葉はあるが、変える項目が読めない（「Only make it brighter」）。全体の変更の言葉があっても、範囲を狭めない
      // 契約にはしない（P1-A-004 の 5 回目）
      return ask('unresolved_exclusive', {
        ja: '依頼は「だけ」と限定していますが、何を変えるのか（項目）が読み取れませんでした。変える項目（例：3D の照明の明るさ、背景色、見出し）と新しい内容を書いて、もう一度依頼してください。',
        en: 'The request says "only", but it isn\'t clear which field should change. Name the field (for example, the 3D lighting brightness, the background color or the heading) and the new content, and ask again.',
        ko: '요청에 "만"으로 범위를 한정했지만 무엇을 바꿀지(항목) 알 수 없습니다. 바꿀 항목(예: 3D 조명 밝기, 배경색, 제목)과 새 내용을 적어서 다시 요청해 주세요.',
      });
    else if (restricted && (!intent.broad || exclusiveRequest))
      return ask('unresolved_restricted', unresolvedQuestion(intent.unresolved));
    // 向きの読めない項目の名指し（「the button is sacred」「見出しは聖域です」）は、変えてよい根拠にも、変えない根拠にも
    // しない。広い依頼でも、範囲を狭めない契約（その項目も変えてよい）にはせず確かめる
    else if (intent.unresolved.length || unclearSections.length)
      return ask('unresolved_field', unresolvedQuestion(intent.unresolved, unclearSections));
    else if (oneDevice) {
      // 端末だけを名指しした広い依頼（「スマホで見やすくして」）：選んだ範囲の、その端末の葉（並び・表示・3D のスマホの
      // 設定）だけ。範囲を狭めない契約にはしない（もう一方の端末を変えさせない。P1-A-004 の 6 回目）
      permit = deviceScopePaths(doc, userBases, oneDevice);
      if (!permit.length) return ask('device_unrepresentable', deviceQuestion(oneDevice));
    } else
      return {
        contract: deepFreeze({
          ...base,
          kind: 'open',
          permit: null,
          membership: [],
          presence: [],
          literals: [],
          target: null,
          current: {},
        }),
      };
  }

  // 10. 利用者の選んだ範囲の外（ページを選んで色・メニューを頼んだ）は、推論せずに確かめる
  if (userBases) {
    const out = permit.filter(
      (p) => !pathAllowed(p, userBases) && !userBases.some((b) => pathAllowed(b, [p])),
    );
    const outMember = membership.filter((m) => !memberInScope(m.path, userBases));
    const outPresence = presence.filter((r) => !pathAllowed(r.path, userBases));
    if (out.length || outMember.length || outPresence.length)
      return ask(
        'outside_user_scope',
        outsideQuestion([
          ...out,
          ...outMember.map((m) => m.path),
          ...outPresence.map((r) => r.path),
        ]),
      );
  }

  // 11. 変えてよい項目（allowedPaths）を指定したときは、その中だけ（重なりがなければ確かめる）
  if (allowed) {
    const abs = (userBases ?? []).flatMap((b) => allowed.map((a) => `${b}.${a}`));
    const inter = resolved ? intersect(permit, abs) : abs;
    // 付け外しは、項目の指定の中のものだけ（指定が付け外しのパスより狭ければ、付け外しはできない）
    presence = presence.filter((r) => pathAllowed(r.path, abs));
    if (!inter.length && !presence.length)
      return ask('allowed_paths_mismatch', {
        ja: `依頼の${labels(intent.modify, 'ja')}は、変えてよい項目（${allowed.join(', ')}）に含まれていません。変えてよい項目を選び直すか、依頼を書き直してください。`,
        en: `The ${labels(intent.modify, 'en')} in the request isn't among the fields allowed to change (${allowed.join(', ')}). Select the field again or rephrase the request.`,
        ko: `요청한 ${labels(intent.modify, 'ko')}은(는) 바꿀 수 있는 항목(${allowed.join(', ')})에 포함되어 있지 않습니다. 항목을 다시 선택하거나 요청을 고쳐 주세요.`,
      });
    permit = inter;
    membership.length = 0;
  }

  // 12. 守る値は、変えてよいパス・項目の指定（allowedPaths）より強い：守る値の中のパスは変えてよいパスから外す。外して
  //     何も残らない、または名指しして削除する部品に守る値があるときは、推論せずに確かめる（守れない約束で推論しない）
  // （守る値のある部品の「消さない・隠さない」は、部品の中の別の項目の変更を妨げない）
  const guardedPaths = guarded.guards.map((g) => g.path);
  const before = permit.length;
  permit = permit.filter((p) => !pathAllowed(p, guardedPaths));
  const removesGuarded = membership.some(
    (m) =>
      m.mode === 'remove' &&
      (m.ids ?? []).some((id) => guarded.visible.some((v) => v.endsWith(`.sections[${id}]`))),
  );
  // 守る値を含む付け外し（「ボタンを消して、ボタンの文言は変えないで」）も確かめる
  const presenceGuarded = presence.some(
    (r) =>
      guardedPaths.some((g) => pathAllowed(g, [r.path]) || pathAllowed(r.path, [g])) &&
      guarded.guards.some(
        (g) => (pathAllowed(g.path, [r.path]) || pathAllowed(r.path, [g.path])) && g.value !== null,
      ),
  );
  if (
    (before > 0 && !permit.length && !membership.length && !presence.length) ||
    removesGuarded ||
    presenceGuarded
  )
    return ask('protect_conflict', {
      ja: `依頼で変える箇所は、変えないように頼まれた${labels(intent.keep, 'ja') || '部品'}に含まれています。変える項目と変えない項目を書き分けて、もう一度依頼してください。`,
      en: `What the request changes is part of the ${labels(intent.keep, 'en') || 'section'} that should stay unchanged. Say separately what to change and what to keep, and ask again.`,
      ko: `요청으로 바꿀 부분이 바꾸지 말라고 한 ${labels(intent.keep, 'ko') || '섹션'}에 포함되어 있습니다. 바꿀 항목과 그대로 둘 항목을 나누어 적어서 다시 요청해 주세요.`,
    });

  // 13. 向きの読めない項目（unresolved）の値が、変えてよいパスの中・削除する部品の中にあるときは確かめる（読めない節で
  //     変えてよい範囲を広げない。変えてよいパスの外なら、契約の検査がその値の変更を止める）
  if (intent.unresolved.length || unclearSections.length) {
    const unclear = [
      ...intent.unresolved.map((f) => protectGuards(doc, [f], [])),
      protectGuards(doc, [], unclearSections),
    ].flatMap((g) => ('unsupported' in g ? [] : [g]));
    const unclearPaths = unclear.flatMap((g) => g.guards.map((x) => x.path));
    const overlaps = [...permit, ...presence.map((r) => r.path)].some(
      (p) => pathAllowed(p, unclearPaths) || unclearPaths.some((u) => pathAllowed(u, [p])),
    );
    const removesUnclear = membership.some(
      (m) =>
        m.mode === 'remove' &&
        (m.ids ?? []).some((id) =>
          unclear.some((g) => g.visible.some((v) => v.endsWith(`.sections[${id}]`))),
        ),
    );
    if (overlaps || removesUnclear)
      return ask('unresolved_field', unresolvedQuestion(intent.unresolved, unclearSections));
  }

  permit = [...new Set(permit)];
  const current: Record<string, string> = {};
  for (const p of permit) {
    const v = valueAt(doc, p);
    if (typeof v === 'string') current[p] = v;
  }
  const single = singleComponent([...permit, ...presence.map((r) => r.path)]);
  if (!target && single) target = single;
  // 契約は推論・直し・最後の確かめ・提案で同じもの（作った後は変えられない）
  return {
    contract: deepFreeze({
      ...base,
      kind: target && single && !membership.length ? 'fields' : 'paths',
      permit,
      membership,
      presence,
      literals: literalChecks(literals, permit, input.contentLocale, doc),
      target: single ? target : null,
      current,
    }),
  };
}

/** 契約を凍結する（推論の出力・直し・提案の途中で、許可を広げる書き換えができないように） */
function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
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
const hasItems = (s: Section) => {
  const props = s.props as Record<string, unknown>;
  return Array.isArray(props.items) || Array.isArray(props.rows);
};
/** 部品に今あるボタン（props のキー） */
const ctaObjectsPresent = (s: Section) => {
  const props = s.props as Record<string, unknown>;
  return CTA_KEYS.filter((k) => props[k] && typeof props[k] === 'object');
};

/** 部品に 1 つの変更を当てた文書（部品の型に合わなければ null。型にないキーは検証で落ちるので、値が残るかも見る） */
function tryUpdate(
  doc: SiteDocument,
  c: Comp,
  op: { changes?: Record<string, unknown>; unset?: string[] },
): SiteDocument | null {
  try {
    return applyOps(doc, [
      {
        op: 'update_section',
        pageId: c.page.id,
        sectionId: c.section.id,
        changes: op.changes ?? {},
        unset: op.unset ?? [],
      },
    ]).document;
  } catch {
    return null;
  }
}

/** 部品の型で、その項目（props からの相対）を消せるか：値をなくす、または空の文字にできる */
function removable(doc: SiteDocument, c: Comp, rel: string): boolean {
  if (tryUpdate(doc, c, { unset: [rel] })) return true;
  const parts = rel.split('.');
  const blank = parts.reduceRight<unknown>((acc, k) => ({ [k]: acc }), '');
  return typeof valueAt(doc, `${sectionBase(c)}.${rel}`) === 'string'
    ? !!tryUpdate(doc, c, { changes: blank as Record<string, unknown> })
    : false;
}

/** 部品に足せるボタン（今ない、部品の型が持てるボタンのキー） */
function ctaAddable(doc: SiteDocument, c: Comp): string[] {
  const present = ctaObjectsPresent(c.section);
  return CTA_KEYS.filter((k) => {
    if (present.includes(k)) return false;
    const out = tryUpdate(doc, c, {
      changes: { props: { [k]: { label: 'x', action: { type: 'page', pageId: c.page.id } } } },
    });
    return !!out && valueAt(out, `${sectionBase(c)}.props.${k}`) !== undefined;
  });
}

// ---- 端末 ----

/** パスがどの端末だけのものか（`…layout.mobile`・`…scene.mobile`・`…scene.display.desktop`）。共通なら null */
function deviceOfPath(p: string): Device | null {
  const m =
    /\.layout\.(mobile|desktop)(?:\.|$)/.exec(p) ??
    /^pages\[[^\]]+\]\.scene\.(?:display\.)?(mobile|desktop)(?:\.|$)/.exec(p);
  if (!m) return null;
  return m[1] === 'desktop' && !/\.display\.|\.layout\./.test(p) ? null : (m[1] as Device);
}

/** 許可のパスの中の、その端末だけの葉（なければ空：端末ごとに分けられない） */
function deviceSubpaths(p: string, d: Device): string[] {
  const own = deviceOfPath(p);
  if (own) return own === d ? [p] : [];
  if (/^pages\[[^\]]+\]\.sections\[[^\]]+\](?:\.layout)?$/.test(p))
    return [`${p.replace(/\.layout$/, '')}.layout.${d}`];
  const scene = /^(pages\[[^\]]+\]\.scene)(?:\.display)?$/.exec(p)?.[1];
  if (scene)
    return d === 'mobile' && !p.endsWith('.display')
      ? [`${scene}.mobile`, `${scene}.display.mobile`]
      : [`${scene}.display.${d}`];
  return [];
}

/**
 * 許可をその端末の葉に絞る。項目（見出し・3D など）ごとに、絞った後に何も残らない項目があれば、その項目は端末ごとに
 * 分けられない（lost）。3D のカメラの距離のように、共通の葉とスマホの葉の両方があれば、スマホの葉だけを残す
 */
function narrowToDevice(permit: string[], d: Device): { permit: string[] } | { lost: FieldKind[] } {
  const out: string[] = [];
  const kept = new Map<string, number>();
  for (const p of permit) {
    const key = fieldsOfPath(p)[0] ?? p;
    const subs = deviceSubpaths(p, d);
    kept.set(key, (kept.get(key) ?? 0) + subs.length);
    out.push(...subs);
  }
  const lost = [...kept].filter(([, n]) => n === 0).map(([k]) => k as FieldKind);
  return lost.length ? { lost } : { permit: [...new Set(out)] };
}

/** 選んだ範囲（null はサイト全体）の、その端末だけの葉（部品の並び・表示と、3D のその端末の設定） */
function deviceScopePaths(doc: SiteDocument, bases: string[] | null, d: Device): string[] {
  const out: string[] = [];
  for (const page of doc.pages) {
    const candidates = [
      ...page.sections.map((s) => `pages[${page.id}].sections[${s.id}].layout.${d}`),
      ...(page.scene ? deviceSubpaths(`pages[${page.id}].scene`, d) : []),
    ];
    out.push(...candidates.filter((c) => !bases || pathAllowed(c, bases)));
  }
  return out;
}

// ---- 文言でない項目 ----

/** 具体的な項目を読む項目（familyDetail） */
const DETAILED = ['scene', 'theme', 'form', 'items', 'image'] as const;
const SUBFIELD_EXAMPLE: Record<FamilyWithDetail, Record<Loc, string>> = {
  scene: {
    ja: '3D の回転の速さ・カメラの距離・照明の明るさ',
    en: 'the 3D rotation speed, camera distance or lighting brightness',
    ko: '3D 회전 속도, 카메라 거리, 조명 밝기',
  },
  theme: {
    ja: '背景色・メインカラー・見出しのフォント',
    en: 'the background color, primary color or heading font',
    ko: '배경색, 메인 컬러, 제목 글꼴',
  },
  form: {
    ja: '送信後の文・入力欄',
    en: 'the success message or the input fields',
    ko: '완료 메시지, 입력란',
  },
  items: {
    ja: '特長の項目すべて',
    en: 'all items of the features section',
    ko: '특징 섹션의 모든 항목',
  },
  image: { ja: 'メインビジュアルの画像', en: 'the hero image', ko: '메인 비주얼 이미지' },
};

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
  restricted: boolean,
  devices: Device[],
): Got {
  const one = <T>(xs: T[]) => (intent.broad ? xs : xs.length === 1 ? xs : null);
  // 項目の中の具体的な項目（3D の回転の速さ・見出しのフォント・送信後の文）。名指ししていればそれだけ。読めない具体的な
  // 項目の言葉が付いた限定した依頼は確かめる（親の項目全体で代えない。P1-A-004 の 5 回目）
  const detail = (DETAILED as readonly string[]).includes(f)
    ? familyDetail(f as FamilyWithDetail, intent.changeText)
    : { parts: [], unmapped: [] };
  if (!detail.parts.length && detail.unmapped.length && restricted)
    return {
      reason: 'subfield_unresolved',
      question: {
        ja: `依頼の${labels([f], 'ja')}の中の「${detail.unmapped.join('」「')}」が、どの項目か決められませんでした。変える項目（例：${SUBFIELD_EXAMPLE[f as FamilyWithDetail]?.ja ?? labels([f], 'ja')}）を書いて、もう一度依頼してください。`,
        en: `It isn't clear which part of the ${labels([f], 'en')} "${detail.unmapped.join('", "')}" refers to. Name the setting to change (for example, ${SUBFIELD_EXAMPLE[f as FamilyWithDetail]?.en ?? labels([f], 'en')}) and ask again.`,
        ko: `요청한 ${labels([f], 'ko')}의 "${detail.unmapped.join('", "')}"이(가) 어느 항목인지 정하지 못했습니다. 바꿀 항목(예: ${SUBFIELD_EXAMPLE[f as FamilyWithDetail]?.ko ?? labels([f], 'ko')})을 적어서 다시 요청해 주세요.`,
      },
    };
  const within = (bases: string[]) =>
    detail.parts.length ? bases.flatMap((b) => detail.parts.map((x) => `${b}.${x}`)) : bases;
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
      return { permit: within(picked.map((p) => `pages[${p.id}].scene`)), membership: [] };
    }
    case 'theme':
      return { permit: within(['theme']), membership: [] };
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
          (detail.parts.length
            ? detail.parts
            : ['fields', 'purpose', 'submitLabel', 'successMessage']
          ).map((k) => `${sectionBase(c)}.props.${k}`),
        ),
        membership: [],
      };
    }
    case 'layout': {
      // 限定した依頼で、並び・表示を変える部品が名指しで 1 つに決まらなければ確かめる（選んだ範囲のすべての部品の表示・
      // 並びで代えない。P1-A-004 の 5 回目）
      if (restricted && !named.narrowed && named.list.length > 1) return many(named.list);
      // 部品を名指し（または 1 つ）したときは、その部品だけを動かせる（ほかの部品の相対の順は変えない。6 回目）
      return layoutGrant(
        named.list,
        intent.layoutAspects,
        devices,
        named.narrowed || named.list.length === 1,
      );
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
  devices: Device[],
): { permit: string[]; membership: Membership[] } | null {
  const out = { permit: [] as string[], membership: [] as Membership[] };
  const targets = named.narrowed ? named.list : named.list.length === 1 ? named.list : [];
  // 移動・非表示：対象の部品の、その端末の並び・表示の葉と、対象だけを動かす並べ替え（P1-A-004 の 6 回目）
  const moving = intent.structure.filter((k) => k === 'move' || k === 'hide');
  if (moving.length) {
    if (!targets.length) return null;
    const aspects: LayoutAspect[] = [
      ...(moving.includes('move') ? (['order'] as const) : []),
      ...(moving.includes('hide') ? (['hidden'] as const) : []),
    ];
    const g = layoutGrant(targets, aspects, devices, true);
    out.permit.push(...g.permit);
    out.membership.push(...g.membership);
  }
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
    }
  }
  return out.permit.length || out.membership.length ? out : null;
}

/**
 * 並び・表示の許可（P1-A-004 の 6 回目）：対象の部品 × 端末 × 面（順番・表示）の葉（`…layout.mobile.order`）。端末を
 * 名指ししなければ両方の端末と、ページの部品の並べ替え（共通の並び。順番を変えるときだけ）。対象が決まっていれば、並べ替えで
 * 動かせるのは対象の部品だけ（ほかの部品の相対の順を守る）。端末を名指ししたときは、共通の並びを変えさせない
 */
function layoutGrant(
  targets: Comp[],
  aspects: LayoutAspect[],
  devices: Device[],
  targeted: boolean,
): { permit: string[]; membership: Membership[] } {
  const asp: LayoutAspect[] = aspects.length ? aspects : ['order', 'hidden'];
  const devs = devices.length ? devices : BOTH_DEVICES;
  const permit = targets.flatMap((t) =>
    devs.flatMap((d) => asp.map((a) => `${sectionBase(t)}.layout.${d}.${a}`)),
  );
  const membership: Membership[] = [];
  if (devs.length === 2 && asp.includes('order'))
    for (const pageId of new Set(targets.map((t) => t.page.id)))
      membership.push({
        path: `pages[${pageId}].sections[]`,
        mode: 'reorder',
        ...(targeted
          ? { ids: targets.filter((t) => t.page.id === pageId).map((t) => t.section.id) }
          : {}),
      });
  return { permit, membership };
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
    if (ls.length !== 1) continue;
    const l = ls[0]!;
    // 文言の項目（見出し・小見出し・本文・ボタン）と、今の値が文字の 1 つの項目（送信後の文・ページのタイトル・3D の
    // 代替テキストなど。P1-A-004 の 5 回目）
    const textual = ['heading', 'subheading', 'body', 'ctaLabel'].includes(field);
    const paths = permit.filter(
      (p) =>
        fieldsOfPath(p).includes(field) &&
        isLeafText(p, field) &&
        (textual || (FREE_TEXT_LEAF.test(p) && typeof valueAt(doc, p) === 'string')),
    );
    // 同じ項目が複数の部品にある広い依頼では、かっこで示した文言だけを検査する（どれか 1 つが新しい文言。6 回目）
    if (!paths.length || (paths.length > 1 && !l.quoted)) continue;
    if (!l.values.every((v) => fitsLocale(v, locale))) continue;
    if (!l.quoted && !l.values.every(looksLikeWording)) continue;
    // 今の文言を指すかっこ（置き換えの形でなく、節に作り変える言葉があり、値が今の文言と同じ）：「ボタンの文言「資料を
    // 請求」を短くして」は今の文言を示しているので、新しい文言として検査しない（今の値に「変える」依頼は変更にならない）。
    // 置き換えの形・作り変える言葉のない節・今と違う値は、新しい文言のまま（違う値を成功にしない）
    if (
      currentReference(l) &&
      paths.some((p) => l.values.some((v) => norm(v) === norm(valueAt(doc, p))))
    )
      continue;
    out.push({
      path: paths[0]!,
      field,
      values: l.values,
      ...(paths.length > 1 ? { others: paths.slice(1) } : {}),
    });
  }
  return out;
}

/**
 * 文言の項目でない項目のうち、利用者の文言をそのまま入れる項目（送信後の文・送信ボタン・ページのタイトル・3D の代替
 * テキスト・ラベル）。色・フォント・数値の項目は、依頼の言葉（「落ち着いた青」）が値の書き方と違うので検査しない
 */
const FREE_TEXT_LEAF = /\.(?:successMessage|submitLabel|title|alt|label)$/;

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

// ---- 守る値 ----

/** 部品の中の、項目に当たる守るパス（props からの相対）。fieldsOfPath の分類と同じ項目 */
function sectionGuardPaths(f: FieldKind, s: Section): string[] {
  const props = s.props as Record<string, unknown>;
  const ctas = CTA_KEYS.filter((k) => props[k] && typeof props[k] === 'object');
  switch (f) {
    case 'heading':
      return ['props.heading'];
    case 'subheading':
      return ['props.subheading'];
    case 'body':
      // 本文：本文と、メインビジュアルの説明の文（小見出し）。fieldsOfPath は小見出しを本文にも数える
      return ['props.body', 'props.subheading'];
    case 'ctaLabel':
      return [...ctas.map((k) => `props.${k}.label`), 'props.submitLabel'];
    case 'ctaAction':
      return ctas.map((k) => `props.${k}.action`);
    case 'items':
      return ['props.items', 'props.rows'];
    case 'image':
      // 部品の画像と、項目（事例のカードなど）の中の画像
      return [
        ...Object.keys(props)
          .filter((k) => IMAGE_KEY.test(k))
          .map((k) => `props.${k}`),
        ...['items', 'rows'].flatMap((list) =>
          (Array.isArray(props[list]) ? (props[list] as Record<string, unknown>[]) : []).flatMap(
            (x) =>
              typeof x?.id === 'string'
                ? Object.keys(x)
                    .filter((k) => IMAGE_KEY.test(k))
                    .map((k) => `props.${list}[${x.id as string}].${k}`)
                : [],
          ),
        ),
      ];
    case 'form':
      return s.type === 'contact_form'
        ? ['props.fields', 'props.purpose', 'props.submitLabel', 'props.successMessage']
        : [];
    case 'layout':
      return ['layout'];
    default:
      return [];
  }
}

/**
 * 変えないように頼まれた項目・部品から、守る値（文書の具体的なパスと元の値）を決める。項目はサイト全体の同じ項目
 * すべて（どの部品の項目か決めない：多く守る向きにしか働かない）。文書に場所のない項目（価格）は unsupported
 */
function protectGuards(
  doc: SiteDocument,
  protect: FieldKind[],
  protectSections: string[],
):
  | { guards: Guard[]; order: OrderGuard[]; translations: TranslationGuard[]; visible: string[] }
  | { unsupported: FieldKind[] } {
  const paths = new Map<string, FieldKind | 'section'>();
  const order: OrderGuard[] = [];
  const unsupported: FieldKind[] = [];
  const add = (p: string, f: FieldKind | 'section') => {
    if (!paths.has(p)) paths.set(p, f);
  };
  for (const f of new Set(protect)) {
    switch (f) {
      case 'heading':
      case 'subheading':
      case 'body':
      case 'ctaLabel':
      case 'ctaAction':
      case 'items':
      case 'image':
      case 'form':
      case 'layout':
        for (const page of doc.pages)
          for (const section of page.sections)
            for (const rel of sectionGuardPaths(f, section))
              add(`pages[${page.id}].sections[${section.id}].${rel}`, f);
        if (f === 'image') {
          add('theme.logo', f);
          for (const page of doc.pages) add(`pages[${page.id}].scene.fallbackImage`, f);
        }
        if (f === 'layout')
          for (const page of doc.pages)
            order.push({
              path: `pages[${page.id}].sections[]`,
              ids: page.sections.map((x) => x.id),
            });
        break;
      case 'scene':
        for (const page of doc.pages) add(`pages[${page.id}].scene`, f);
        break;
      case 'pageTitle':
        for (const page of doc.pages) add(`pages[${page.id}].title`, f);
        break;
      case 'theme':
        add('theme', f);
        break;
      case 'navigation':
        add('navigation', f);
        break;
      case 'price':
        unsupported.push(f);
        break;
      default: {
        const unknown: never = f;
        throw new Error(`守る値の決め方がない項目: ${String(unknown)}`);
      }
    }
  }
  if (unsupported.length) return { unsupported };
  for (const page of doc.pages)
    for (const section of page.sections)
      if (protectSections.includes(section.id))
        add(`pages[${page.id}].sections[${section.id}]`, 'section');
  const guards: Guard[] = [...paths].map(([path, field]) => ({
    path,
    field,
    value: stableJson(valueAt(doc, path)),
  }));
  // 守る値のある部品（値が今ある部品）は、消さない・隠さない
  const visible = new Set<string>();
  for (const g of guards) {
    const m = /^pages\[[^\]]+\]\.sections\[[^\]]+\]/.exec(g.path);
    if (m && g.value !== null) visible.add(m[0]);
  }
  // 守る項目の訳：言語別の訳の項目のうち、守るパスの中の項目（見出しを守れば、どの言語の見出しも変えさせない）
  const translations: TranslationGuard[] = [];
  const guardPaths = guards.map((g) => g.path);
  const table = (doc as { translations?: Record<string, Record<string, unknown>> }).translations;
  if (table && guardPaths.length)
    for (const f of translatableFields(doc)) {
      const at = docPathOfKey(f.key, doc);
      if (!at || !pathAllowed(at, guardPaths)) continue;
      for (const lang of Object.keys(table))
        translations.push({ lang, key: f.key, value: stableJson(table[lang]?.[f.key]) });
    }
  return { guards, order, translations, visible: [...visible] };
}

/** 訳の項目のキー（`section:S.props.heading`・`page:P.title`・`scene:P.alt`・`nav:N.label`）の、文書全体の表記のパス */
function docPathOfKey(key: string, doc: SiteDocument): string | null {
  const m = /^(section|page|scene|nav):([^.]+)\.(.+)$/.exec(key);
  if (!m) return key.startsWith('meta.') ? key : null;
  const [, kind, id, rest] = m as unknown as [string, string, string, string];
  if (kind === 'section') {
    const page = doc.pages.find((p) => p.sections.some((x) => x.id === id));
    return page ? `pages[${page.id}].sections[${id}].${rest}` : null;
  }
  if (kind === 'page') return `pages[${id}].${rest}`;
  if (kind === 'scene') return `pages[${id}].scene.${rest}`;
  return `navigation.items[${id}].${rest}`;
}

/** キーの順によらない JSON（値がなければ null） */
function stableJson(v: unknown): string | null {
  if (v === undefined) return null;
  const sort = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(sort)
      : x && typeof x === 'object'
        ? Object.fromEntries(
            Object.keys(x as object)
              .sort()
              .map((k) => [k, sort((x as Record<string, unknown>)[k])]),
          )
        : x;
  return JSON.stringify(sort(v));
}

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
  const changed = changedPaths(before, after);
  for (const p of changed) {
    if (p.endsWith('[]')) {
      if (contract.permit !== null && !pathAllowed(p, contract.permit)) {
        const rule = contract.membership.find((m) => m.path === p);
        if (!rule || !membershipOk(rule, before, after))
          issues.push({ path: p, kind: 'membership' });
      }
    } else if (contract.permit !== null && !pathAllowed(p, contract.permit)) {
      // 付け外しの許可：消すだけ・足すだけ（残したボタンのリンク先の書き換えなどは外れ）
      const rule = contract.presence.find((r) => pathAllowed(p, [r.path]));
      if (!rule || !presenceOk(rule, before, after)) issues.push({ path: p, kind: 'outside' });
    }
    if (fieldsOfPath(p).some((f) => contract.protect.includes(f)))
      issues.push({ path: p, kind: 'protected' });
    else if (contract.protectSections.some((id) => p.includes(`.sections[${id}]`)))
      issues.push({ path: p, kind: 'protected' });
  }
  // 変えないように頼まれた部品は消さない
  for (const id of contract.protectSections)
    if (!after.pages.some((pg) => pg.sections.some((s) => s.id === id)))
      issues.push({ path: `section:${id}`, kind: 'protected' });
  // 守る値：操作を当てた後の文書で、同じパスの値が元のままか（部品・ページの削除、親の置き換え、項目の付け外しで消えた・
  // 変わった値も見つける。変わった葉のパスの分類だけに頼らない。P1-A-004 の 5 回目）
  for (const g of contract.guards)
    if (stableJson(valueAt(after, g.path)) !== g.value)
      issues.push({ path: g.path, kind: 'protected' });
  const table = (after as { translations?: Record<string, Record<string, unknown>> }).translations;
  for (const t of contract.translationGuards)
    if (stableJson(table?.[t.lang]?.[t.key]) !== t.value)
      issues.push({ path: `translations.${t.lang}.${t.key}`, kind: 'protected' });
  for (const o of contract.orderGuards) {
    const now = valueAt(after, o.path.slice(0, -2));
    const ids = Array.isArray(now) ? now.map((x) => String((x as { id?: unknown }).id)) : [];
    const kept = ids.filter((id) => o.ids.includes(id));
    if (kept.join('\n') !== o.ids.filter((id) => ids.includes(id)).join('\n'))
      issues.push({ path: o.path, kind: 'protected' });
  }
  for (const v of contract.visible) {
    if (valueAt(after, v) === undefined) {
      issues.push({ path: v, kind: 'protected' });
      continue;
    }
    for (const device of ['desktop', 'mobile'])
      if (
        !!valueAt(before, `${v}.layout.${device}.hidden`) !==
        !!valueAt(after, `${v}.layout.${device}.hidden`)
      )
        issues.push({ path: `${v}.layout.${device}.hidden`, kind: 'protected' });
  }
  if (changed.length)
    for (const l of contract.literals) {
      const group = [l.path, ...(l.others ?? [])];
      if (!group.some((p) => l.values.some((x) => norm(x) === norm(valueAt(after, p)))))
        issues.push({ path: l.path, kind: 'literal' });
    }
  return dedupe(issues);
}

/**
 * 変わったパス（契約の検査用）。並び・表示の既定値（hidden: false・order: 0・空の端末）は、値がないのと同じに読む
 * （見え方が変わらない書き方の違いで外れにしない）。なかった親の項目（`layout`・`mobile`）が足されたとき・あった親の項目が
 * 消えたときは、中の葉のパスに分ける（`…layout.mobile.order`。親のパスのままでは端末・項目の葉の許可と比べられない）
 */
function changedPaths(before: SiteDocument, after: SiteDocument): string[] {
  const b = layoutDefaults(before);
  const a = layoutDefaults(after);
  return changedLeafPaths(b, a).flatMap((p) => {
    if (p.endsWith('[]') || p === '(root)') return [p];
    const vb = valueAt(b, p);
    const va = valueAt(a, p);
    if (vb === undefined && isObj(va)) return leavesOf(va, p);
    if (va === undefined && isObj(vb)) return leavesOf(vb, p);
    return [p];
  });
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function leavesOf(v: Record<string, unknown>, prefix: string): string[] {
  const out: string[] = [];
  for (const [k, x] of Object.entries(v))
    out.push(
      ...(isObj(x) && Object.keys(x).length ? leavesOf(x, `${prefix}.${k}`) : [`${prefix}.${k}`]),
    );
  return out.length ? out : [prefix];
}

function layoutDefaults(doc: SiteDocument): SiteDocument {
  const copy = structuredClone(doc);
  for (const page of copy.pages)
    for (const s of page.sections) {
      const layout = s.layout as Record<string, Record<string, unknown> | undefined> | undefined;
      if (!layout) continue;
      for (const d of BOTH_DEVICES) {
        const x = layout[d];
        if (!x) continue;
        if (x.hidden === false) delete x.hidden;
        if (x.order === 0) delete x.order;
        if (!Object.keys(x).length) delete layout[d];
      }
      if (!Object.keys(layout).length) delete (s as { layout?: unknown }).layout;
    }
  return copy;
}

/** 付け外しの許可に合うか：remove はあった値がなくなった（空の文字・部品ごとの削除を含む）、add はなかった値を足した */
function presenceOk(rule: Presence, before: SiteDocument, after: SiteDocument): boolean {
  const was = valueAt(before, rule.path);
  const now = valueAt(after, rule.path);
  return rule.mode === 'remove'
    ? was !== undefined && (now === undefined || now === '')
    : was === undefined;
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
      ? `追加・削除・並べ替えは ${contract.membership.map((m) => `${shortPath(m.path)}（${MODE_LABEL[m.mode]}${m.ids ? `：${m.mode === 'reorder' ? '動かせるのは ' : ''}${m.ids.join(', ')}${m.mode === 'reorder' ? '。ほかの部品の順は変えない' : ''}` : ''}）`).join('・')}だけです。`
      : '';
    const pres = contract.presence.length
      ? `付け外しは ${contract.presence.map((r) => `${shortPath(r.path)}（${r.mode === 'remove' ? '削除だけ。残すなら元のまま' : '追加だけ。今あるものは変えない'}）`).join('・')}だけです。`
      : '';
    const dev =
      contract.devices.length === 1
        ? `依頼は${contract.devices[0] === 'mobile' ? 'スマホ' : 'PC'}だけの変更です（もう一方の端末の表示・共通の並びは変えない）。`
        : '';
    const protectedHit = issues.filter((i) => i.kind === 'protected');
    out.push(
      `${lead}${dev}${where}${member}${pres}${keep}${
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
  // 並べ替え：顔ぶれが同じ。動かせる部品（ids）が決まっていれば、それ以外の部品の相対の順は前と同じ（P1-A-004 の
  // 6 回目：対象を決めた移動で、ほかの部品を並べ替えさせない）
  if (a.length !== b.length || !a.every((x) => b.includes(x))) return false;
  if (!rule.ids) return true;
  const rest = (xs: string[]) => xs.filter((x) => !rule.ids!.includes(x)).join('\n');
  return rest(a) === rest(b);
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

function unresolvedQuestion(fields: FieldKind[], sectionIds: string[] = []): Record<Loc, string> {
  if (!fields.length && sectionIds.length)
    return {
      ja: '依頼で名指しした部品を変えるのか変えないのか、読み取れませんでした。変える項目と新しい内容（変えない部品があればそれも）を書いて、もう一度依頼してください。',
      en: "It isn't clear whether the section named in the request should change. Name what to change and the new content (and anything to keep), and ask again.",
      ko: '요청에서 언급한 섹션을 바꾸는지 그대로 두는지 알 수 없습니다. 바꿀 항목과 새 내용(그대로 둘 섹션이 있으면 그것도)을 적어서 다시 요청해 주세요.',
    };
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

/** 名指しした部品の種類が選んだ範囲にない */
function missingSectionQuestion(
  types: string[],
  focus: string[],
  doc: SiteDocument,
): Record<Loc, string> {
  const name = (l: Loc) =>
    types
      .map((t) => SECTION_WORDS.find(([k]) => k === t)?.[1][l] ?? t)
      .join(l === 'ja' ? '・' : ', ');
  const where = notFoundQuestion([], focus, doc);
  const area = /（(.*)）/.exec(where.ja)?.[1] ?? '';
  return {
    ja: `選んだ範囲（${area}）に${name('ja')}がありません。${name('ja')}のあるページか部品を選んで、もう一度依頼してください。`,
    en: `There is no ${name('en')} in the selected area (${area}). Select the page or section that has it and ask again.`,
    ko: `선택한 범위(${area})에 ${name('ko')}이(가) 없습니다. 해당 섹션이 있는 페이지나 섹션을 선택하고 다시 요청해 주세요.`,
  };
}

/** 端末ごとに分けられない変更（P1-A-004 の 6 回目） */
function deviceQuestion(d: Device, fields: FieldKind[] = []): Record<Loc, string> {
  const dev = {
    mobile: { ja: 'スマホ', en: 'mobile', ko: '모바일' },
    desktop: { ja: 'PC', en: 'desktop', ko: 'PC' },
  }[d];
  const what = fields.length;
  return {
    ja: `依頼は${dev.ja}だけの変更ですが、${what ? labels(fields, 'ja') : '部品の追加・削除・共通の並び・ボタンの付け外し'}は PC とスマホで共通なので、${dev.ja}だけを変えることはできません。${dev.ja}だけで変えられるのは、部品の並び・表示（隠す）と 3D の${dev.ja}の表示です。両方の端末で変えてよければ端末の指定を外し、${dev.ja}だけなら並び・表示の変更として、もう一度依頼してください。`,
    en: `The request is for ${dev.en} only, but ${what ? `the ${labels(fields, 'en')}` : 'adding or removing sections or buttons and the shared section order'} is shared by desktop and mobile, so it can't change on ${dev.en} alone. On ${dev.en} only, you can change the section order, hide sections, and the ${dev.en} 3D display. To change both, ask again without the device; for ${dev.en} only, ask for an order or visibility change.`,
    ko: `요청은 ${dev.ko}만 바꾸는 것이지만 ${what ? labels(fields, 'ko') : '섹션·버튼의 추가와 삭제, 공통 순서'}은(는) PC와 모바일에서 공통이라 ${dev.ko}만 바꿀 수 없습니다. ${dev.ko}만 바꿀 수 있는 것은 섹션의 순서·표시(숨기기)와 3D의 ${dev.ko} 표시입니다. 두 기기 모두 바꿔도 되면 기기 지정을 빼고, ${dev.ko}만이라면 순서·표시 변경으로 다시 요청해 주세요.`,
  };
}

/** 部品の型で消せない項目の削除（ボタンの文言・リンク先、メインビジュアルの見出し、CTA の部品の主ボタン） */
function requiredQuestion(f: FieldKind, whole: boolean): Record<Loc, string> {
  if (whole)
    return {
      ja: 'このボタンは部品に必須なので、ボタンだけを消すことはできません。部品ごと削除するか、ボタンの文言・リンク先を変える依頼として、もう一度依頼してください。',
      en: "This button is required by the section, so it can't be removed on its own. Remove the whole section, or ask to change the button label or link instead.",
      ko: '이 버튼은 섹션에 꼭 필요해서 버튼만 삭제할 수 없습니다. 섹션째 삭제하거나, 버튼 문구·링크를 바꾸는 요청으로 다시 요청해 주세요.',
    };
  if (isCta(f))
    return {
      ja: `ボタンには${labels([f], 'ja')}が必要なので、${labels([f], 'ja')}だけを消すことはできません。ボタンごと削除しますか？ ボタンごと消すなら「ボタンを削除して」、別の${labels([f], 'ja')}にするなら新しい内容を書いて、もう一度依頼してください。`,
      en: `A button needs a ${labels([f], 'en')}, so the ${labels([f], 'en')} can't be removed on its own. To remove the whole button, ask "Remove the button"; to change it, give the new ${labels([f], 'en')} and ask again.`,
      ko: `버튼에는 ${labels([f], 'ko')}이(가) 필요해서 ${labels([f], 'ko')}만 삭제할 수 없습니다. 버튼째 삭제하려면 "버튼을 삭제해 주세요", 바꾸려면 새 내용을 적어서 다시 요청해 주세요.`,
    };
  return {
    ja: `この部品には${labels([f], 'ja')}が必要なので、消すことはできません。新しい${labels([f], 'ja')}を書くか、部品ごと削除する依頼として、もう一度依頼してください。`,
    en: `This section needs a ${labels([f], 'en')}, so it can't be removed. Give the new ${labels([f], 'en')}, or ask to remove the whole section.`,
    ko: `이 섹션에는 ${labels([f], 'ko')}이(가) 필요해서 삭제할 수 없습니다. 새 ${labels([f], 'ko')}을(를) 적거나 섹션째 삭제하는 요청으로 다시 요청해 주세요.`,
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
