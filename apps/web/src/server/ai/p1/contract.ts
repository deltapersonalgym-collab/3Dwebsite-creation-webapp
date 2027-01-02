import {
  applyOps,
  changedLeafPaths,
  oneLine,
  pathAllowed,
  pathLabelIn,
  translatableFields,
  type EditOp,
  type SiteDocument,
} from '@mirai/site-schema';
import {
  familyDetail,
  FIELD_LABEL,
  hasName,
  LAY_VERB,
  nameKey,
  norm,
  quoted,
  PART_SECTIONS,
  ownerType,
  pageKind,
  quotedPage,
  reworks,
  SECTION_WORDS,
  SITE_FIELDS,
  type Addition,
  type Device,
  type FamilyWithDetail,
  type FieldKind,
  type LayoutAspect,
  type Literal,
  type OwnerName,
  type PageRef,
  type Prohibition,
  type PutPart,
  type SectionKind,
  type Structure,
  type Trend,
  type UnreadClause,
} from './edit-request';
import { FIELD_PLACES, WORD_PLACES, fieldsOfPath, pathsAt, placesOf } from './field-places';
import {
  areaLabel,
  fieldPaths,
  listed,
  mainHeading,
  quoted as inQuotes,
  sectionLabel,
  shortPath,
  WHOLE_SITE,
  type EditIntent,
} from './intent';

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
/** 足す要素の名前として読む、一覧の項目の文言（特長の項目・メニュー・フォームの入力欄） */
const MEMBER_WORDS: FieldKind[] = ['items', 'navigation', 'form'];
const isCta = (f: FieldKind) => f === 'ctaLabel' || f === 'ctaAction';
const BOTH_DEVICES: Device[] = ['mobile', 'desktop'];
const CTA_KEYS = ['primaryCta', 'secondaryCta', 'primary', 'secondary'] as const;

export interface Membership {
  /** 並び・顔ぶれのパス（`pages[P].sections[]`・`pages[]`・`navigation.items[]`・`…props.items[]`） */
  path: string;
  /** add：既存を残して追加だけ／remove：ids の要素の削除だけ／reorder：顔ぶれを変えない並べ替え */
  mode: 'add' | 'remove' | 'reorder';
  ids?: string[];
  /**
   * 頼まれた削除（remove）：出力が何かを変えたら、これらの要素は後の文書にないこと（P1-A-004 の 9 回目。ids は消してよい
   * 要素の許可で、これは消すように頼まれた要素の義務。本文を消す依頼の部品ごとの削除のような、代わりの許可には付けない）
   */
  mustRemove?: string[];
  /** 追加の決まり（種類・数・末尾だけ・ページのメニュー。P1-A-004 の 7 回目） */
  create?: CreateSpec;
}

/** 追加の決まり：足す要素の種類（部品の種類・ページの種類）ごとの数、全体の数、末尾だけ、ページのメニュー */
export interface CreateSpec {
  /**
   * 種類ごとの数。部品・ページは種類（type・kind）、メニューの項目（navigation.items[]）は行き先のページ（pageId）で
   * 数える（「トップへの項目と製品ページへの項目」は、行き先ごとに 1 つずつ。P1-A-004 の 9 回目）
   */
  byType?: Record<string, { min: number; max: number | null }>;
  count?: { min: number; max: number | null };
  /** 既存の要素の後ろにだけ足す（メニューの項目） */
  appendOnly?: boolean;
  /** The index in the list where the new elements begin ("…に項目を追加して、2番目に置いて" is 1) */
  at?: number;
  /** pages[]：足したページごとに、メニューの末尾に足した項目がちょうど 1 つ */
  nav?: boolean;
  /** navigation.items[]：足した項目は、足したページへのものだけ */
  navForAdded?: boolean;
  /** navigation.items[]：足した項目の行き先は、依頼で名指ししたページだけ（「製品のページの項目を追加」） */
  navTargets?: string[];
  /**
   * 足した要素の中に、それぞれ入る文言（依頼で名指しした、文書にまだない新しい文言。「「保証」という特長を足して」。
   * 違う文言の要素を足して成功にしない。P1-A-004 の 7 回目の行列）。合成では重ねない（同じ文言でも、節ごとの義務として
   * 残す。10 回目）
   */
  texts?: string[];
  /**
   * 足した要素の項目の文言（「見出しが「Alpha」のよくある質問」の見出し。P1-A-004 の 10 回目）：足した要素の中に、その
   * 項目の葉で、この文言のものがある（ほかの項目に置いた同じ文言では満たさない）。依頼が読んだ項目の文言を、足す要素の
   * 決まりから落とさない
   */
  fields?: { field: FieldKind; value: string }[];
  /**
   * 文言の義務（texts・fields）を持つ足した要素の数（P1-A-004 の 10 回目）。節ごとに数え、合成では足す（同じ文言の 2 つの
   * 節は 2）。数を 1 つに決めた追加の節は 1、2 つ以上ありうる追加の節（「「Alpha」という FAQ を 2 つ」）は、文言がそれぞれの
   * 要素のものか 1 つの要素のものか読めないので 2（2 つ以上）。2 以上で、足す要素も 2 つ以上ありうれば、文言の和では
   * 要素ごとの義務もその数も表せないので確かめる（createBindingLost）
   */
  named?: number;
}

/**
 * 値の決まり（P1-A-004 の 7 回目）：操作の向きと決定的な値。present：値が残る（差し替え・書き換えで消さない）、bool：
 * 隠す・表示に戻す（hidden の真偽）、equals：決まった値（数値・リンク先。キーの順によらない JSON）、gt・lt：今の値より
 * 大きい・小さい（速く・明るく・近づける）
 */
export type ValueExpect =
  | { kind: 'present' }
  | { kind: 'bool'; value: boolean }
  | { kind: 'equals'; value: string }
  | { kind: 'gt' | 'lt'; value: number };
export interface ValueRule {
  path: string;
  expect: ValueExpect;
  /**
   * 頼まれた変更そのもの（数値・倍率・リンク先・URL・表示の向き・増減）。出力が何かを変えたら、この値になっていること
   * （合成した依頼の一部の節だけを当てた出力を成功にしない。文言の決まりと同じ。P1-A-004 の 8 回目）。付けなければ、
   * 変えるならこの値（変えなくてもよい）
   */
  required?: true;
  /**
   * 増減（gt・lt）の決まりの組（P1-A-004 の 9 回目）：同じ組の決まりは、どれか 1 つが満たされればよい（1 つの増減の依頼
   * が当たりうる葉の候補。「近づけて」の PC とスマホのカメラの距離）。組が違えば、それぞれ満たすこと（別々に頼まれた
   * 増減：「回転を速く、照明を明るく」）。組がなければ、パスごとの組
   */
  group?: string;
  /** 決まった値を入れてよいほかのパス（足すボタンの場所の候補。どこか 1 つがこの値ならよい。F26） */
  others?: string[];
}

/**
 * 位置の決まり（P1-A-004 の 7 回目）：動かす部品（ids。null は足した部品）が、基準の部品（ref）の直後・直前、または
 * 先頭・末尾にあること。device が mobile ならスマホの並び（order と元の順）、null なら共通の並び
 */
export interface PositionRule {
  page: string;
  ids: string[] | null;
  ref: string | null;
  /** nth: the place counted from the top, in the order that each device shows */
  relation: 'after' | 'before' | 'first' | 'last' | 'nth';
  nth?: number;
  device: Device | null;
}

/** 明示した禁止：顔ぶれ（部品・ページ）の追加・削除をさせない。types があれば、その種類の追加・削除だけ */
export interface MembershipGuard {
  path: string;
  forbid: ('add' | 'remove')[];
  types?: string[];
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
  /**
   * 頼まれた付け外しの組（P1-A-004 の 9 回目）：出力が何かを変えたら、組ごとにどれか 1 つの付け外しがされていること
   * （足すボタンの場所の候補：主・副のどちらか）。組がなければ、パスごとの組（それぞれ頼まれた付け外し）
   */
  group?: string;
  /**
   * 組の中で足す数（P1-C-004）。「ボタンを 1 つ追加」は、主・副の候補のどちらか 1 つだけ：候補をすべて足した出力を通さない。
   * 決めていなければ 1 つ以上
   */
  count?: Range;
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
  /** The part of the 3D scene that brings the value along. The value is held as long as the part is there */
  part?: string;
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
  /** 値の決まり（操作の向き・決定的な値） */
  values: ValueRule[];
  /** 位置の決まり（基準の部品・先頭・末尾） */
  positions: PositionRule[];
  /** 明示した禁止（部品・ページの追加・削除） */
  membershipGuards: MembershipGuard[];
  /** 新しく作らせない項目（「見出しを足さない」：足した部品の中の見出しも数える） */
  prohibitNew: FieldKind[];
  /** 消させない項目（「画像を消さない」：今ある値が残る） */
  prohibitRemoved: FieldKind[];
}

export type ContractResult = { contract: EditContract } | { question: string; reason: string };

export interface ContractInput {
  userScope: string[] | null | undefined;
  allowedPaths: string[] | null | undefined;
  focus: string[] | null | undefined;
  /**
   * 依頼の文のページの名指しで絞る前の対象（画面の範囲か、対象の特定の推論の結果）。節ごとの依頼では、節ごとに名指しした
   * ページでこれを絞る（P1-A-004 の 8 回目）。渡さなければ focus
   */
  located?: string[] | null;
  doc: SiteDocument;
  responseLocale: Loc;
  contentLocale: Loc;
}

// ---- 操作の一覧（P1-A-004 の 7 回目） ----

export type OpKind = 'update' | 'add' | 'remove' | 'move' | 'hide' | 'show';
export type FamilyKey = FieldKind | 'cta' | 'section' | 'page';
export const OP_KINDS: OpKind[] = ['update', 'add', 'remove', 'move', 'hide', 'show'];

const TEXT_OPS = (required: string): Record<OpKind, string> => ({
  update: 'permit: the resolved component leaf; literal: exact wording when quoted',
  add: 'presence add (only when the leaf is absent); clarify:already_present otherwise',
  remove: `presence remove (unset or blank only); clarify:field_required when ${required}`,
  move: 'clarify:op_unsupported (a text field has no position; move the section instead)',
  hide: 'clarify:op_unsupported (hide the section instead)',
  show: 'clarify:op_unsupported',
});
const COLLECTION_OPS = (what: string): Record<OpKind, string> => ({
  update: `permit: existing ${what} subtrees only (no membership change)`,
  add: `membership add on ${what}[] with count; retained members unchanged; "at the end": append only; any other place: clarify:place_unsupported`,
  remove: `membership remove of the named ${what} (quoted label); clarify:member_unresolved / collection_min`,
  move: `membership reorder of the named ${what} (others keep their relative order)`,
  hide: 'clarify:op_unsupported',
  show: 'clarify:op_unsupported',
});
const UPDATE_ONLY = (update: string): Record<OpKind, string> => ({
  update,
  add: 'clarify:op_unsupported',
  remove: 'clarify:op_unsupported',
  move: 'clarify:op_unsupported',
  hide: 'clarify:op_unsupported',
  show: 'clarify:op_unsupported',
});

/**
 * 項目の種類 × 操作の種類の、契約の決め方（文書の型 document.ts と操作 ops.ts の 17 種類から決めた有限の一覧）。
 * 'clarify:…' の組み合わせは、型で表せない・向きの決まらない依頼で、推論の前に確かめる（resolveEditContract は
 * この一覧で、確かめるかを決める）。それ以外は、決まった許可（葉のパス・付け外し・顔ぶれ・値・位置）にする
 */
export const OPERATION_INVENTORY: Record<FamilyKey, Record<OpKind, string>> = {
  heading: TEXT_OPS('the section type requires a heading (hero, cta, contact_form)'),
  subheading: TEXT_OPS('never (optional)'),
  body: {
    ...TEXT_OPS('the section type requires a body (text)'),
    remove:
      'presence remove (unset, or blank where the schema allows an empty body); unrestricted request on a text section also permits removing that one section (membership remove, legacy E10); restricted ("only the body") = the blank only',
  },
  ctaLabel: {
    ...TEXT_OPS('always (a button needs a label)'),
    add: 'presence add of a missing button object (count 1); clarify:already_present when the button exists (a button always has a label)',
    update: 'permit: the resolved button label leaf; literal: exact wording when quoted',
  },
  ctaAction: {
    ...TEXT_OPS('always (a button needs a destination)'),
    update:
      'permit: the resolved button action; value: exact action for a URL, e-mail, phone or named page',
    add: 'presence add of the requested number of missing button objects (default 1); an existing button with a named destination: update of its action to that destination (value rule); clarify:already_present otherwise',
  },
  cta: {
    update: 'permit: the resolved button label leaf',
    add: 'presence add of the requested number of missing button objects (default 1; a named destination is a value rule on the added button)',
    remove:
      'presence remove of the button object; clarify:field_required when the section requires it',
    move: 'clarify:op_unsupported',
    hide: 'clarify:op_unsupported',
    show: 'clarify:op_unsupported',
  },
  items: COLLECTION_OPS('props.items / props.rows'),
  form: {
    update:
      'permit: the named form part (fields member subtrees, purpose, submitLabel, successMessage)',
    add: 'fields: membership add on props.fields[] with count; no part: add one contact_form section',
    remove:
      'fields: membership remove of the named fields (min 1); no part: remove the contact_form section; scalar part: presence remove if allowed',
    move: 'fields: reorder of the named fields; no part: move the contact_form section',
    hide: 'no part: hide the contact_form section (hidden=true); part: clarify:op_unsupported',
    show: 'no part: show the contact_form section (hidden=false); part: clarify:op_unsupported',
  },
  image: {
    update:
      'permit: the existing image slot; value: present (a replacement must not delete it); clarify:field_not_found when the slot is empty (use add)',
    add: 'presence add to an empty image slot; clarify:already_present when the slot is filled',
    remove: 'presence remove of the existing image slot; clarify:already_absent when empty',
    move: 'clarify:op_unsupported',
    hide: 'clarify:op_unsupported',
    show: 'clarify:op_unsupported',
  },
  scene: {
    update:
      'permit: the named scene parts (or the scene); value: present; trend/number/factor: value rule on the one numeric leaf',
    add: 'presence add of pages[P].scene when the page has none; clarify:already_present',
    remove:
      'presence remove of pages[P].scene; clarify:already_absent; parts: clarify:op_unsupported',
    move: 'clarify:op_unsupported (a camera or light "move" with a named part or trend is read as update)',
    hide: 'clarify:op_unsupported',
    show: 'clarify:op_unsupported',
  },
  theme: {
    ...UPDATE_ONLY('permit: the named theme parts (or theme); logo is the image family'),
    add: 'read as update of the named theme parts (theme values always exist)',
  },
  layout: {
    update: 'permit: device leaves (order, hidden) of the named sections',
    add: 'clarify:op_unsupported',
    remove: 'clarify:op_unsupported',
    move: 'permit: order leaves; membership reorder of the named sections; position rule for a reference or top/bottom',
    hide: 'permit: hidden leaves; value: hidden=true; clarify:already_in_state',
    show: 'permit: hidden leaves; value: hidden=false; clarify:already_in_state',
  },
  price: {
    update: 'clarify:field_not_found (no price field in the schema)',
    add: 'clarify:field_not_found',
    remove: 'clarify:field_not_found',
    move: 'clarify:field_not_found',
    hide: 'clarify:field_not_found',
    show: 'clarify:field_not_found',
  },
  pageTitle: UPDATE_ONLY('permit: pages[P].title and the menu label of that page'),
  navigation: COLLECTION_OPS('navigation.items'),
  slug: UPDATE_ONLY('permit: pages[P].slug of one page'),
  seo: UPDATE_ONLY('permit: pages[P].seo and pages[P].description of one page'),
  section: {
    update:
      'permit: the props subtree of the named section (exclusive section request; layout excluded)',
    add: 'membership add on pages[P].sections[] restricted by type and count; a named place (top, bottom, above or below a section) is a position rule on the added section, never a move; an untyped add needs a section word, else clarify:structure_target; a place that is not one place: clarify:place_unclear',
    remove: 'membership remove of the one named section',
    move: 'permit: order leaves; membership reorder of the named section; position rule',
    hide: 'permit: hidden leaves; value: hidden=true; clarify:already_in_state',
    show: 'permit: hidden leaves; value: hidden=false; clarify:already_in_state',
  },
  page: {
    update: 'locator only (the page named by kind or title scopes the edit)',
    add: 'membership add on pages[] restricted by kind and count + one appended menu item per added page',
    remove: 'clarify:op_unsupported (page removal is not delegated to AI edits)',
    move: 'clarify:op_unsupported',
    hide: 'clarify:op_unsupported',
    show: 'clarify:op_unsupported',
  },
};

const PAGE_WORD = /\bpages?\b|ページ|頁|페이지/i;

/** 部品の種類の言葉（確かめの質問用） */
const sectionWord = (t: SectionKind, l: Loc) => SECTION_WORDS.find(([k]) => k === t)?.[1][l] ?? t;

/** 一覧で、確かめる組み合わせか */
export function opClarifies(f: FamilyKey, op: OpKind): boolean {
  return OPERATION_INVENTORY[f][op].startsWith('clarify');
}

const labels = (fields: FieldKind[], loc: Loc) =>
  [...new Set(fields)].map((f) => FIELD_LABEL[f][loc]).join(loc === 'ja' ? '・' : ', ');

/**
 * The questions whose answer can be a new wording, or that can come from a word of it ("제목을 빛, 색, 형태로": the color). Elsewhere the
 * advice to quote it leads away from what is asked
 */
const WORDING_REASONS = new Set([
  'already_present',
  'ambiguous_literal',
  'field_required',
  'outside_user_scope',
  'protect_only',
  'unresolved',
  'unresolved_exclusive',
  'unresolved_field',
  'unresolved_restricted',
]);

/** 顔ぶれの変更（追加・削除・並べ替え）の呼び名（項目の名前で書けない、確かめの質問の一部） */
const STRUCTURE_LABEL: Record<Loc, string> = {
  ja: '部品・ページ・項目の追加・削除・並べ替え',
  en: 'adding, removing or reordering sections, pages or items',
  ko: '섹션·페이지·항목의 추가·삭제·순서 변경',
};

/**
 * 依頼から編集の契約を決める。決まらなければ確かめの質問。変える節が 2 つ以上で、端末・操作・位置・同じ項目の繰り返しが
 * あるときは、節ごとに契約を決めて合わせる（対象・項目・端末・操作を節ごとに結び付ける。節をまたいだ掛け合わせで
 * 許可を広げない。P1-A-004 の 7 回目）
 */
export function resolveEditContract(intent: EditIntent, input: ContractInput): ContractResult {
  // 節に分けられなかった依頼で、2 つ以上のページを名指しし、違う項目・値・操作を頼んでいれば、どのページにどの変更かを
  // 結び付けられないので確かめる（P1-A-004 の 8 回目：ページの掛け合わせで許可を広げない）。同じ項目を同じ値にするだけ
  // （「トップと製品ページのメインビジュアルの見出しを「…」に」）は、どのページでも同じ決まりなので結び付けは要らない
  if (intent.clauses.length < 2) {
    const named = new Set<string>();
    for (const r of intent.pageRefs.filter((x) => x.role === 'locator'))
      for (const p of pagesFor(r, input.doc)) named.add(p.id);
    const values = new Set(intent.literals.flatMap((l) => l.values).map(norm));
    const broadcast =
      new Set(intent.modify).size <= 1 && values.size <= 1 && !intent.structure.length;
    if (named.size >= 2 && !broadcast)
      return {
        reason: 'page_binding_unresolved',
        question: pageBindingQuestion()[input.responseLocale],
      };
  }
  if (intent.unclearOwner)
    return {
      reason: 'owner_unclear',
      question: ownerQuestion(intent.unclearOwner)[input.responseLocale],
    };
  // "Remove the last question in the FAQ": never the whole section
  if (intent.partActedOn)
    return {
      reason: 'member_unresolved',
      question: partQuestion(intent.partActedOn, intent, input)[input.responseLocale],
    };
  // "In the contact form, change the heading": the form is named, and none of its parts
  const ofSection: FieldKind[] = ['heading', 'subheading', 'ctaLabel', 'ctaAction', 'image'];
  if (
    intent.unresolved.includes('form') &&
    intent.modify.length &&
    intent.modify.every((f) => ofSection.includes(f)) &&
    !intent.structure.includes('add')
  )
    return {
      reason: 'unresolved_field',
      question: unresolvedQuestion(['form'], [])[input.responseLocale],
    };
  // Something goes to a place by a verb that wasn't read. Where the place is a section of the site, no other question comes first
  const addOrChange = intent.unclearPut && {
    reason: 'add_or_change',
    question: addOrChangeQuestion(intent.unclearPut)[input.responseLocale],
  };
  if (addOrChange && intent.unreadName) return addOrChange;
  // A clause that isn't understood is never dropped, and opens nothing
  let unread = intent.unreadClause && {
    reason: 'unresolved_field',
    question: unreadClauseQuestion(intent.unreadClause)[input.responseLocale],
  };
  if (intent.unreadName) {
    // The section is named, but not as the one to change ("お客様の声が長いので、見出しを短くして"): only its selection makes that clear
    const name = intent.unreadName;
    const all = focusComponents(null, input.doc);
    const hits = sectionsNamed(all, { name, said: name, sure: true }, input.doc);
    const ids = hits.map((x) => x.section.id);
    const selected = input.userScope?.length
      ? input.userScope.every((r) => ids.some((id) => r === `section:${id}`))
      : false;
    const question = ids.length
      ? unresolvedQuestion([], ids)
      : ownerMissingQuestion(name, intent, input, all);
    if (!selected && ids.length && unread) return unread;
    if (selected) unread = null;
    else
      return {
        reason: ids.length ? 'unresolved_field' : 'section_not_found',
        question: question[input.responseLocale],
      };
  }
  const r =
    intent.clauses.length >= 2 ? resolveCompound(intent, input) : resolveContract(intent, input);
  if ('question' in r) return unread && r.reason === unread.reason ? unread : r;
  // 追加の決まりが、足す要素ごとの結び付けを保てているか（P1-A-004 の 9 回目）。保てなければ推論の前に確かめる
  if (r.contract.membership.some((m) => m.create && createBindingLost(m.create)))
    return {
      reason: 'create_binding_unresolved',
      question: createBindingQuestion()[input.responseLocale],
    };
  // 足す依頼の新しい文言を捨てない（P1-A-004 の 10 回目）：要素を足す契約で、依頼が読んだ新しい文言（文書にないかっこの
  // 文言・名前）が、契約のどの決まり（文言の検査・足す要素の文言・値の決まり）にも残っていなければ、推論の前に確かめる
  // （読めた文言を、足す要素にも今ある項目にも当てずに落とさない。特定の言い方ではなく、契約の結果で確かめる）
  if (droppedWording(intent, r.contract, input.doc).length)
    return {
      reason: 'create_binding_unresolved',
      question: createBindingQuestion()[input.responseLocale],
    };
  // An open contract checks nothing: when something is to be added and it isn't known what, ask
  if (intent.unreadAdd && r.contract.permit === null)
    return {
      reason: 'create_binding_unresolved',
      question: createBindingQuestion()[input.responseLocale],
    };
  if (addOrChange) return addOrChange;
  // Everything the request lists as added is in the contract, or is asked about: a part is never dropped from the list
  if (intent.additions.length && !additionsKept(intent, r.contract))
    return {
      reason: 'create_binding_unresolved',
      question: createBindingQuestion()[input.responseLocale],
    };
  // A button's label and destination are in the contract, or are asked about (feedback 3)
  const button = droppedButtonPart(intent, r.contract, input.doc);
  if (button) return { reason: button.reason, question: button.question[input.responseLocale] };
  // A place that the contract leaves no way to: every output would be refused after the inference
  const stuck = r.contract.positions.find((p) => !placeReachable(p, r.contract, input.doc));
  if (stuck)
    return { reason: 'place_no_room', question: noRoomQuestion(stuck)[input.responseLocale] };
  // 頼まれた操作の義務と、明示の禁止・守る値が両立しない（「本文を消して、部品は消さないで」）：どの出力も契約に合わない
  // ので、推論の前に確かめる（9 回目の不変条件 6）
  if (obligationConflict(r.contract))
    return {
      reason: 'prohibition_conflict',
      question: prohibitionConflictQuestion()[input.responseLocale],
    };
  if (unread) return unread;
  // A quote of a text that is on the site can say which text is meant
  const existing = new Set(allStrings(input.doc).map(quoted));
  const described = intent.described.find((x) => !existing.has(quoted(x.said)));
  if (described)
    return {
      reason: 'wording_unclear',
      question: describedQuestion(described)[input.responseLocale],
    };
  // "Change the colors to blue, but not the FAQ": the theme belongs to the whole site
  if (intent.exceptsSection && r.contract.permit?.some((path) => path.startsWith('theme')))
    return {
      reason: 'outside_named_section',
      question: themeLimitQuestion(intent.keepSections)[input.responseLocale],
    };
  // The same for a limit that can't be checked: an exception with a part that isn't read, and, when the request can change a whole section or
  // more, a ban ("何も消さないで") and a thing that is to stay ("brand slogan は変えないで")
  const { permit } = r.contract;
  const limits = [
    ...intent.unreadExceptions,
    ...(permit === null || intent.broad ? intent.keepUnknown : []),
    ...intent.unguarded
      .filter((x) => !permit || (!x.layout && permit.some((path) => path.endsWith('.props'))))
      .map((x) => x.said),
  ];
  if (limits.length)
    return {
      reason: 'protect_unrecognized',
      question: limitQuestion(limits)[input.responseLocale],
    };
  return r;
}

/** 節ごとの契約を決めて合わせる */
function resolveCompound(intent: EditIntent, input: ContractInput): ContractResult {
  const loc = input.responseLocale;
  // 端末を名指しした節と、名指ししない並び・表示の節が混ざると、端末がどの節に掛かるか決まらない
  const layoutOps = (c: EditIntent) =>
    c.structure.some((k) => k === 'move' || k === 'hide' || k === 'show') ||
    c.modify.includes('layout');
  // "On mobile, shorten the heading and hide the FAQ": the device can stand in no clause at all
  if (intent.devices.length && intent.clauses.some((c) => !c.devices.length && layoutOps(c)))
    return {
      reason: 'device_scope_ambiguous',
      question: {
        ja: '依頼の一部だけに端末（スマホ・PC）が書かれていて、ほかの並び・表示の変更がどの端末のものか決まりません。変更ごとに端末（スマホ・PC・両方）を書いて、もう一度依頼してください。',
        en: "Only part of the request names a device (mobile or desktop), so it isn't clear which device the other order or visibility change applies to. Name the device (mobile, desktop or both) for each change and ask again.",
        ko: '요청의 일부에만 기기(모바일·PC)가 적혀 있어, 다른 순서·표시 변경이 어느 기기에 해당하는지 알 수 없습니다. 변경마다 기기(모바일·PC·둘 다)를 적어서 다시 요청해 주세요.',
      }[loc],
    };
  // 節に分けた読みが、依頼全体の読みの項目・操作・ページの名指しを落としていないか（P1-A-004 の 9 回目）。節に分けると
  // 述語のない修飾の句（「メニューに製品のページの」）が節に入らず、足す先（メニュー）・行き先（ページ）が節から落ちて、
  // 別の並び（製品ページの仕様の行）への追加に読めることがある。落ちていれば、節ごとの契約を作らずに確かめる（節の読みで
  // 依頼全体の決まりを置き換えない）
  {
    const key = (r: PageRef) => r.kind ?? norm(r.text);
    const fields = new Set(intent.clauses.flatMap((c) => c.modify));
    const ops = new Set(intent.clauses.flatMap((c) => c.structure));
    const pageKeys = new Set(intent.clauses.flatMap((c) => c.pageRefs.map(key)));
    const lostFields = intent.modify.filter((f) => !fields.has(f));
    if (
      lostFields.length ||
      intent.structure.some((k) => !ops.has(k)) ||
      intent.pageRefs.some((r) => r.role !== 'keep' && !pageKeys.has(key(r)))
    )
      return {
        reason: 'clause_binding_unresolved',
        question: {
          ja: `依頼を変更ごとに分けると、一部（${labels(lostFields, 'ja') || 'ページ・操作'}）がどの変更のものか決まりません。変更ごとに、対象（ページ・部品・項目）と内容を 1 つの文に書いて、もう一度依頼してください。`,
          en: `When the request is split into separate changes, part of it (${labels(lostFields, 'en') || 'a page or operation'}) can't be matched to a change. Write each change as its own sentence with its target (page, section, field) and content, and ask again.`,
          ko: `요청을 변경별로 나누면 일부(${labels(lostFields, 'ko') || '페이지·작업'})가 어느 변경에 해당하는지 정할 수 없습니다. 변경마다 대상(페이지·섹션·항목)과 내용을 한 문장으로 적어서 다시 요청해 주세요.`,
        }[loc],
      };
  }
  // 足す節のある依頼の、操作のない文言の節（P1-A-004 の 10 回目）：「제목이 "알파"인 자주 묻는 질문 섹션」を節に分けると、
  // 修飾の句の文言が、足す要素の説明か今ある要素の変更か決まらない。どちらにも当てずに確かめる
  if (
    intent.clauses.some((c) => c.structure.includes('add') || c.addPage) &&
    intent.clauses.some((c) => verblessWording(c).length)
  )
    return { reason: 'create_binding_unresolved', question: createBindingQuestion()[loc] };
  // "特長によくある質問の部品を追加して" is read as two clauses (the owner, and the section to add): ask about both together
  {
    const owner = intent.clauses.find(
      (c) =>
        !c.modify.length && !addsSection(c) && (hasOwner(c) || c.ownerNames.some((o) => o.sure)),
    );
    const made = intent.clauses.find(addsSection);
    if (owner && made) {
      const q = sectionInSectionQuestion(
        { ...made, ownerTypes: owner.ownerTypes, plainSection: owner.plainSection },
        owner.ownerNames.find((o) => o.sure)?.name,
      );
      return { reason: q.reason, question: q.question[loc] };
    }
  }
  const parts: EditContract[] = [];
  // 節ごとの対象（P1-A-004 の 8 回目）：節が名指ししたページ・部品の種類は、その節だけに結び付ける（ほかの節の名指し・
  // 対象の推定で置き換えない）。名指しのない節は、直前の名指しのある節の対象を引き継ぐ（「トップのメインビジュアルの
  // 見出しを…、小見出しを…」）。ほかの節はページを名指ししているのに、引き継げる名指しがない節は確かめる
  const locator = (r: PageRef) => r.role === 'locator';
  const anyPage = intent.clauses.some((c) => c.pageRefs.some(locator));
  const located = input.located ?? input.focus;
  let lastPages: PageRef[] = [];
  let lastSections: SectionKind[] = [];
  let lastNames: OwnerName[] = [];
  // What "it" can mean after the clauses before: a part they add or change, or the section they add
  let said: 'part' | 'section' | null = null;
  let made: SectionKind | null = null;
  let placed: EditIntent | null = null;
  const names = (c: EditIntent) => [...c.ownerNames, ...c.targetNames];
  const everywhere = focusComponents(null, input.doc);
  const named = (name: string): OwnerName => ({ name, said: name, sure: true });
  const byName = intent.clauses.some((c) => names(c).some((o) => o.sure));
  for (const [i, c] of intent.clauses.entries()) {
    if (c === placed) continue;
    const ownPages = c.pageRefs.filter(locator);
    const pageRefs = ownPages.length ? ownPages : lastPages;
    // 部品を足す節（項目のない追加）の部品の種類は、足す部品の種類で、対象の名指しではない。ほかの節から引き継がず、
    // ほかの節に引き継がせない（「よくある質問を足して、部品を 1 つ足して」の 2 つ目を、よくある質問の追加にしない）
    const creating: boolean = c.structure.includes('add') && !c.modify.length;
    // A section that a clause names is its own target, whether it is found or asked about. The one before never takes its place
    const owned = ownersByName(c, input) !== null;
    // 'Replace "Fast" with "Quick"': the wording that is there tells the place
    const quotes =
      c.references.length > 0 &&
      (!c.modify.length ||
        c.references.some((x) => sectionsNamed(everywhere, named(x), input.doc).length));
    const nameless = !c.sectionTypes.length && !owned && !ownPages.length && !creating && !quotes;
    // "Add a button to the hero and hide it on mobile": "it" is the button, not the hero. Only the place of a new element in its
    // list can be kept (newPlaceOf)
    const about =
      nameless && actsOnly(c) && (said === 'section' || !SAID_SECTION.test(c.changeText));
    const ofNew = said === 'section' && nameless && c.modify.length > 0 && OF_IT.test(c.changeText);
    // "Add a gallery section and put it (or: the gallery section) at the top": the new section and its place belong in one sentence
    const notYet =
      made !== null &&
      c.sectionTypes.length === 1 &&
      c.sectionTypes[0] === made &&
      !everywhere.some((x) => x.section.type === made);
    if (
      made &&
      actsOnly(c) &&
      c.structure.every((k) => k === 'move') &&
      (notYet || (said === 'section' && about))
    )
      return { reason: 'clause_unresolved', question: placeOfNewQuestion(made, c)[loc] };
    if (ofNew || (said && about))
      return { reason: 'clause_unresolved', question: clauseQuestion()[loc] };
    // "Add a button to the hero and change the link to …": the new button's or that of the one that is there?
    const newButton = intent.clauses[i - 1]?.fieldOps.cta?.includes('add');
    if (
      newButton &&
      nameless &&
      !c.structure.includes('add') &&
      c.modify.length &&
      c.modify.every((f) => f === 'ctaLabel' || f === 'ctaAction')
    ) {
      const q = buttonPartsQuestion(true, input.doc);
      return { reason: q.reason, question: q.question[loc] };
    }
    // "…に項目を追加して、一番下に移動して": to move or remove something, it has to be named or selected
    if (
      byName &&
      nameless &&
      !c.modify.length &&
      (c.targetNames.length || !input.userScope?.some((r) => r.startsWith('section:')))
    )
      return { reason: 'clause_unresolved', question: clauseQuestion()[loc] };
    // "the main heading" doesn't belong to an owner that is only a name, and the colors belong to no section
    const inherits =
      nameless && (!lastNames.length || (c.modify.length > 0 && !c.targetNames.length));
    const sectionTypes = inherits ? lastSections : c.sectionTypes;
    const taken = inherits && c.modify.some((f) => !SITE_FIELDS.includes(f)) ? lastNames : [];
    const adding: boolean = c.structure.includes('add');
    const next: EditIntent | undefined = adding && !creating ? intent.clauses[i + 1] : undefined;
    const newPlace = next && !ownersByName(next, input) ? newPlaceOf(next) : null;
    if (newPlace) placed = next!;
    if (creating) made = c.createdTypes[0] ?? null;
    if (adding || c.modify.length) said = creating ? 'section' : 'part';
    else if (!nameless) said = null;
    if (ownPages.length) lastPages = pageRefs;
    if (ownPages.length || ((c.sectionTypes.length || owned) && !creating)) {
      lastSections = creating ? [] : sectionTypes;
      lastNames = owned ? names(c) : [];
    }
    if (anyPage && !pageRefs.length)
      return {
        reason: 'page_binding_unresolved',
        question: pageBindingQuestion()[loc],
      };
    const sub: EditIntent = {
      ...c,
      sectionTypes,
      ownerNames: taken.length && adding ? taken : c.ownerNames,
      targetNames: taken.length && !adding ? taken : c.targetNames,
      newPlace: newPlace ?? c.newPlace,
      keep: intent.keep,
      keepWords: intent.keepWords,
      keepSections: intent.keepSections,
      keepDevices: intent.keepDevices,
      protectRest: intent.protectRest,
      exclusiveCue: intent.exclusiveCue || c.exclusiveCue,
      unresolved: intent.unresolved,
      unresolvedSections: intent.unresolvedSections,
      prohibit: intent.prohibit,
      keepUnknown: [],
      // 節の名指し（行き先・作るページを含む）と、依頼全体の「変えない」ページ
      pageRefs: [
        ...pageRefs,
        ...c.pageRefs.filter((r) => !locator(r)),
        ...intent.pageRefs.filter((r) => r.role === 'keep'),
      ],
      conflicts: intent.conflicts,
      clauses: [],
    };
    let focus = input.focus;
    if (pageRefs.length) {
      const pf = resolvePageFocus(sub, {
        userScope: input.userScope,
        focus: located,
        doc: input.doc,
        responseLocale: loc,
      });
      if ('question' in pf) return pf;
      focus = pf.focus;
    }
    let r = resolveContract(sub, { ...input, focus });
    // もう満たしている移動の節（「メインビジュアルを本文の下へ」で、もう本文の下にある）：ほかの節に変更があれば、確かめずに
    // 位置の決まり（後の文書でも、その位置にあること）だけを残す。余分な移動を求めず、位置の義務も捨てない（9 回目の B2）
    if (
      'question' in r &&
      r.reason === 'already_in_state' &&
      c.structure.length > 0 &&
      c.structure.every((k) => k === 'move') &&
      !c.modify.length &&
      intent.clauses.some((x) => x !== c)
    ) {
      positionSatisfiedOk = true;
      try {
        r = resolveContract(sub, { ...input, focus });
      } finally {
        positionSatisfiedOk = false;
      }
    }
    if ('question' in r) return r;
    if (quotes && r.contract.permit === null)
      return { reason: 'reference_not_found', question: referenceQuestion(c.references)[loc] };
    parts.push(r.contract);
  }
  return mergeContracts(parts, loc);
}

/** The clause hides, shows, moves or removes something, and that is all it says */
const actsOnly = (c: EditIntent) =>
  !c.modify.length && c.structure.length > 0 && !c.structure.includes('add');
/** "hide the section", "この部品を隠して": the section itself, not a part of it */
const SAID_SECTION =
  /(?<!\b(?:above|below|under|after|before|beneath|behind|beside|to|of|than|from|in|into|on)\s)\b(?:the|this|that)\s+(?:(?:whole|entire|same)\s+)?(?:section|block)\b|(?:部品|セクション|ブロック)\s*(?:ごと|全体)?\s*(?:[をはも]|だけ)|(?:섹션|블록)\s*(?:째|전체)?\s*[을은도만]/i;
/** "Add a text section and change its heading": the heading of the section that isn't there yet */
const OF_IT = /\b(?:its|their)\b|その|それ(?:の|ら)|(?:^|\s)그(?:것|\s)/i;
/**
 * "…, and put it in second place", "…して、一番上に置いて" after an addition: the place of what is new, in the list it goes to. "Move it" can also
 * mean the section, so that is asked about
 */
function newPlaceOf(c: EditIntent): EditIntent['newPlace'] {
  if (c.sectionTypes.length || c.pageRefs.length || c.references.length) return null;
  if (!actsOnly(c) || !LAY_VERB.test(c.changeText) || SAID_SECTION.test(c.changeText)) return null;
  if (c.structure.some((k) => k !== 'move') || c.devices.length || c.positions.length) return null;
  if (c.unclearPlace) return null;
  return c.destination === 'first' ? 1 : (c.destination ?? c.ordinal);
}

/** 合成した依頼の、もう満たしている移動の節を読む間だけ真（確かめずに、位置の決まりとして残す。同期の処理の中だけ） */
let positionSatisfiedOk = false;

/** The sentence that adds the section and says its place */
function placeOfNewQuestion(type: SectionKind, c: EditIntent): Record<Loc, string> {
  const n = c.ordinal && c.ordinal > 1 && c.ordinal < 6 ? c.ordinal : null;
  const last = c.destination === 'last';
  const at = {
    ja: last ? '一番下に' : n ? `${n}番目に` : '一番上に',
    en: last
      ? 'at the bottom'
      : n
        ? `in ${['second', 'third', 'fourth', 'fifth'][n - 2]} place`
        : 'at the top',
    ko: last ? '맨 아래에' : n ? `${n}번째에` : '맨 위에',
  };
  const name = (l: Loc) => sectionPhrase(type, l);
  return {
    ja: `新しい部品の場所は、追加と同じ文に書いてください（例：${name('ja')}を${at.ja}追加して）。1つの文にまとめて、もう一度依頼してください。`,
    en: `Say in one sentence what to add and where, and ask again. For example: Add ${name('en').replace(/^the (?=([aeiou])?)/i, (_m, vowel) => (vowel ? 'an ' : 'a '))} ${at.en}.`,
    ko: `새 섹션의 위치는 추가하라는 문장에 함께 적어 주세요(예: ${name('ko')}을(를) ${at.ko} 추가해 주세요). 한 문장으로 다시 요청해 주세요.`,
  };
}

function clauseQuestion(): Record<Loc, string> {
  return {
    ja: '依頼のいくつかの変更のうち、何をどう変えるか読み取れない部分があります。変更ごとに、対象の部品・項目と新しい内容を書いて、もう一度依頼してください。',
    en: "Part of the request doesn't say clearly what to change. For each change, name the section or field and the new content, and ask again.",
    ko: '요청의 여러 변경 중 무엇을 어떻게 바꿀지 알 수 없는 부분이 있습니다. 변경마다 대상 섹션·항목과 새 내용을 적어서 다시 요청해 주세요.',
  };
}

function pageBindingQuestion(): Record<Loc, string> {
  return {
    ja: '依頼のいくつかの変更のうち、どのページのものか決まらない変更があります。変更ごとにページ（例：トップの、製品ページの）を書いて、もう一度依頼してください。',
    en: "Part of the request doesn't say which page it applies to. Name the page for each change (for example, on the homepage, on the product page) and ask again.",
    ko: '요청의 여러 변경 중 어느 페이지의 것인지 정할 수 없는 변경이 있습니다. 변경마다 페이지(예: 홈의, 제품 페이지의)를 적어서 다시 요청해 주세요.',
  };
}

/**
 * 節ごとの契約を合わせる。範囲を狭めない節があれば確かめる（ほかの節の限定を開かない）。同じパスに違う文言・値、同じ
 * 並びに違う向きの追加・削除があれば、食い違いとして確かめる
 */
/** 節ごとの契約を合わせる（試験で、合成の不変条件を直接確かめるために公開する） */
export function mergeContracts(parts: EditContract[], loc: Loc): ContractResult {
  const ask = (reason: string, q: Record<Loc, string>): ContractResult => ({
    reason,
    question: q[loc],
  });
  if (parts.some((p) => p.permit === null)) return ask('clause_unresolved', clauseQuestion());
  const literals = new Map<string, LiteralCheck>();
  for (const l of parts.flatMap((p) => p.literals)) {
    const was = literals.get(l.path);
    if (was && was.values.map(norm).join('\n') !== l.values.map(norm).join('\n'))
      return ask('literal_conflict', literalConflictQuestion([was.values[0]!, l.values[0]!]));
    // 同じパス・同じ文言の決まり：ほかに入れてよいパス（others）は両方の節が許すものだけ（上書きで、ある節の「このパスに」
    // の決まりを、別の節の広い候補で弱めない。9 回目の不変条件 4）
    const others = was ? (was.others ?? []).filter((x) => (l.others ?? []).includes(x)) : l.others;
    const { others: _drop, ...rest } = l;
    void _drop;
    literals.set(l.path, others?.length ? { ...rest, others } : rest);
  }
  const values = new Map<string, ValueRule>();
  // 増減の組は節ごと（ほかの節の同じ増減と「どれか 1 つ」にまとめない。9 回目）
  const tagged = parts.flatMap((p, i) =>
    p.values.map((v) => (v.group ? { ...v, group: `${i}|${v.group}` } : v)),
  );
  for (const v of tagged) {
    const was = values.get(v.path);
    if (was && stableJson(was.expect) !== stableJson(v.expect))
      return ask('value_conflict', {
        ja: '依頼の中で、同じ項目に違う値が頼まれています。どちらの値にするか決めて、もう一度依頼してください。',
        en: 'The request asks for different values for the same field. Choose one and ask again.',
        ko: '요청에서 같은 항목에 서로 다른 값을 요청했습니다. 하나를 정해서 다시 요청해 주세요.',
      });
    // 同じパス・同じ値の決まり：どちらかが頼まれた変更（required）なら、頼まれた変更のまま（上書きで義務を落とさない）
    // ほかに入れてよいパスは、両方の節が許すものだけ（文言の決まりと同じ）
    const { others: wasOthers, ...rest } = was ?? v;
    const others = was ? (wasOthers ?? []).filter((x) => (v.others ?? []).includes(x)) : v.others;
    values.set(v.path, {
      ...rest,
      ...(was?.required || v.required ? { required: true as const } : {}),
      ...(others?.length ? { others } : {}),
    });
  }
  const combined = combineMembership(parts.flatMap((p) => p.membership));
  if (isAsked(combined)) return ask(combined.reason, combined.question);
  const { rules: ms, adders } = combined;
  // 2 つ以上の節が同じ並びに足し、どれかの節が足す要素の位置（「特長の下に」「末尾に」）を決めていれば、どの足した要素が
  // どの位置かを結び付けられないので確かめる（位置の決まりを、ほかの節の足した要素に当てない・外さない。8 回目）
  for (const [path, n] of adders) {
    const pageId = /^pages\[([^\]]+)\]\.sections\[\]$/.exec(path)?.[1];
    if (
      n >= 2 &&
      pageId &&
      parts.some((p) => p.positions.some((r) => r.page === pageId && r.ids === null))
    )
      return ask('create_binding_unresolved', createBindingQuestion());
  }
  const targets = new Set(
    parts.map((p) => (p.target ? `${p.target.pageId}/${p.target.sectionId}` : '')),
  );
  const same = targets.size === 1 && !targets.has('') ? parts[0]!.target : null;
  const first = parts[0]!;
  const uniq = <T>(xs: T[]) => {
    const seen = new Set<string>();
    return xs.filter((x) => {
      const k = stableJson(x)!;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const permit = [...new Set(parts.flatMap((p) => p.permit ?? []))];
  // 守る値・禁止・守る並びなどは、すべての節の分を合わせる（最初の節のものだけを引き継がない：節ごとに違えば、どの節の
  // ものも守る。P1-A-004 の 9 回目）。同じパスの守る値は 1 つ（同じ文書から決めるので値は同じ）
  const guards = new Map<string, Guard>();
  for (const g of parts.flatMap((p) => p.guards)) if (!guards.has(g.path)) guards.set(g.path, g);
  const guardPaths = [...guards.keys()];
  // 合わせた守る値が、ほかの節で変えるように頼まれたパス・付け外しと重なるときは、両方は守れないので確かめる
  if (
    permit.some((p) => pathAllowed(p, guardPaths)) ||
    parts.some((p) => p.presence.some((r) => pathAllowed(r.path, guardPaths)))
  )
    return ask('protect_conflict', {
      ja: '依頼の中で、変えるように頼まれた項目が、別の節で変えないように頼まれています。変える項目と変えない項目を書き分けて、もう一度依頼してください。',
      en: 'Part of the request asks to change a field that another part asks to keep unchanged. Say separately what to change and what to keep, and ask again.',
      ko: '요청의 한 부분에서 바꾸라고 한 항목을 다른 부분에서 바꾸지 말라고 했습니다. 바꿀 항목과 그대로 둘 항목을 나누어 적어서 다시 요청해 주세요.',
    });
  const presence = mergePresence(parts);
  if (!presence) return ask('create_binding_unresolved', createBindingQuestion());
  const all = <K extends keyof EditContract>(k: K) =>
    parts.flatMap((p) => p[k] as unknown as unknown[]) as EditContract[K];
  return {
    contract: deepFreeze({
      ...first,
      kind: same && !ms.length && parts.every((p) => p.kind === 'fields') ? 'fields' : 'paths',
      restricted: parts.some((p) => p.restricted),
      permit,
      membership: ms,
      presence: uniq(presence),
      devices: [...new Set(parts.flatMap((p) => p.devices))],
      protect: [...new Set(all('protect'))],
      protectSections: [...new Set(all('protectSections'))],
      guards: [...guards.values()],
      orderGuards: uniq(all('orderGuards')),
      translationGuards: uniq(all('translationGuards')),
      visible: [...new Set(all('visible'))],
      literals: [...literals.values()],
      values: [...values.values()],
      positions: uniq(parts.flatMap((p) => p.positions)),
      membershipGuards: uniq(all('membershipGuards')),
      prohibitNew: [...new Set(all('prohibitNew'))],
      prohibitRemoved: [...new Set(all('prohibitRemoved'))],
      target: same,
      fields: [...new Set(parts.flatMap((p) => p.fields))],
      current: Object.assign({}, ...parts.map((p) => p.current)) as Record<string, string>,
    }),
  };
}

/**
 * One rule per list (P1-C-006): two rules of the same kind on one list are merged, and two different kinds (adding, removing,
 * reordering) are asked about. A list never carries two rules of which only one would be checked. `adders` counts the
 * clauses that add to each list
 */
export function combineMembership(
  all: Membership[],
): { rules: Membership[]; adders: Map<string, number> } | Asked {
  const rules = new Map<string, Membership>();
  const adders = new Map<string, number>();
  for (const m of all) {
    if (m.mode === 'add') adders.set(m.path, (adders.get(m.path) ?? 0) + 1);
    const was = rules.get(m.path);
    if (!was) {
      rules.set(m.path, { ...m, ...(m.ids ? { ids: [...m.ids] } : {}) });
      continue;
    }
    if (was.mode !== m.mode)
      return {
        reason: 'membership_conflict',
        question: {
          ja: '依頼の中で、同じ並びに追加・削除・並べ替えの違う変更が頼まれています。変更を分けて、1 つずつ依頼してください。',
          en: 'The request asks for different kinds of change (add, remove, reorder) to the same list. Split the changes and ask one at a time.',
          ko: '요청에서 같은 목록에 추가·삭제·순서 변경을 함께 요청했습니다. 변경을 나누어 하나씩 요청해 주세요.',
        },
      };
    const create = was.create || m.create ? mergeCreate(was.create, m.create) : undefined;
    if (create === null)
      return { reason: 'create_binding_unresolved', question: createBindingQuestion() };
    const mustRemove = [...new Set([...(was.mustRemove ?? []), ...(m.mustRemove ?? [])])];
    rules.set(m.path, {
      ...was,
      ...(was.ids && m.ids ? { ids: [...new Set([...was.ids, ...m.ids])] } : { ids: undefined }),
      ...(mustRemove.length ? { mustRemove } : {}),
      ...(create ? { create } : {}),
    });
  }
  return {
    rules: [...rules.values()].map((m) => (m.ids === undefined ? omitIds(m) : m)),
    adders,
  };
}

/**
 * 節ごとの付け外しの決まりを合わせる（組は節ごと：それぞれの節の頼みを満たす。9 回目）。2 つの節が同じ場所の候補に足すとき
 * （「ボタンを 1 つ足して、もう 1 つボタンを足して」）は、足す数を合わせる：節ごとの組のままだと、1 つ足しただけの出力が両方を
 * 満たす（P1-C-004）。候補がずれている・候補より多い・両方の節が文言やリンク先を決めている（どのボタンのものか表せない）
 * ときは null（確かめる）
 */
function mergePresence(parts: EditContract[]): Presence[] | null {
  const out: Presence[] = [];
  const groups: { rules: Presence[]; paths: string[]; bound: boolean }[] = [];
  for (const [i, p] of parts.entries()) {
    const own = new Map<string, Presence[]>();
    for (const r of p.presence) {
      if (!r.group) out.push(r);
      else own.set(r.group, [...(own.get(r.group) ?? []), r]);
    }
    for (const [key, rs] of own) {
      const rules = rs.map((r) => ({ ...r, group: `${i}|${key}` }));
      const paths = [...new Set(rs.map((r) => r.path))].sort();
      const bound = [...p.literals, ...p.values].some((x) => pathAllowed(x.path, paths));
      const same = groups.find(
        (g) => g.rules[0]!.mode === rs[0]!.mode && g.paths.some((x) => paths.includes(x)),
      );
      if (!same || rs[0]!.mode !== 'add') {
        groups.push({ rules, paths, bound });
        continue;
      }
      if (same.paths.join('\n') !== paths.join('\n') || (same.bound && bound)) return null;
      const one: Range = { min: 1, max: null };
      const count = sumRange(same.rules[0]!.count ?? one, rs[0]!.count ?? one);
      if (count.min > paths.length) return null;
      same.rules = same.rules.map((r) => ({ ...r, count }));
      same.bound ||= bound;
    }
  }
  return [...out, ...groups.flatMap((g) => g.rules)];
}

function omitIds(m: Membership): Membership {
  const { ids: _ids, ...rest } = m;
  return rest;
}

/** 種類を決めない追加の枠（足す要素の種類を決めない節の分） */
export const ANY_TYPE = '*';
type Range = { min: number; max: number | null };
const sumRange = (x: Range, y: Range): Range => ({
  min: x.min + y.min,
  max: x.max === null || y.max === null ? null : x.max + y.max,
});
/** 追加の決まりの全体の数（決めていなければ、種類ごとの数の和。どちらもなければ上限なし） */
function createCount(c: CreateSpec | undefined): Range {
  if (c?.count) return c.count;
  if (c?.byType) return Object.values(c.byType).reduce(sumRange, { min: 0, max: 0 });
  return { min: 0, max: null };
}

/**
 * 2 つの節の追加の決まりを合わせる（P1-A-004 の 8 回目）。種類を決めた節の種類と数は、種類を決めない節と合わせても
 * 落とさない：種類を決めない節の分は「どの種類でも」の枠（ANY_TYPE）にする（「よくある質問を足して、部品を 1 つ足して」
 * は、合わせて 2 つ、そのうちよくある質問が 1 つ以上）。文言・メニュー・末尾の決まりは両方を残す（文言は節ごとの義務と
 * して並べ、義務を持つ要素の数を足す。10 回目）。行き先を決めたメニューの
 * 項目と決めない項目を合わせると、どの項目がどの行き先か表せないので null（確かめる）
 */
function mergeCreate(a: CreateSpec | undefined, b: CreateSpec | undefined): CreateSpec | null {
  if (!!a?.navTargets !== !!b?.navTargets) return null;
  // Two additions to one list: which of the new elements has the place can't be told
  if (a?.at !== undefined || b?.at !== undefined) return null;
  const buckets = (c: CreateSpec | undefined): Record<string, Range> =>
    c?.byType ? { ...c.byType } : { [ANY_TYPE]: createCount(c) };
  const byType = buckets(a);
  for (const [k, v] of Object.entries(buckets(b)))
    byType[k] = byType[k] ? sumRange(byType[k], v) : v;
  const typed = Object.keys(byType).some((k) => k !== ANY_TYPE);
  const count = sumRange(createCount(a), createCount(b));
  const named = wordedEntities(a) + wordedEntities(b);
  return {
    ...(typed ? { byType } : {}),
    ...(count.min > 0 || count.max !== null ? { count } : {}),
    ...(a?.appendOnly || b?.appendOnly ? { appendOnly: true } : {}),
    ...(a?.nav || b?.nav ? { nav: true } : {}),
    ...(a?.navForAdded || b?.navForAdded ? { navForAdded: true } : {}),
    ...(a?.navTargets && b?.navTargets
      ? { navTargets: [...new Set([...a.navTargets, ...b.navTargets])] }
      : {}),
    // 文言の義務は重ねずに並べ、義務を持つ要素の数を足す（10 回目：同じ文言の 2 つの義務を 1 つの和にしない）
    ...(a?.texts || b?.texts ? { texts: [...(a?.texts ?? []), ...(b?.texts ?? [])] } : {}),
    ...(a?.fields || b?.fields ? { fields: [...(a?.fields ?? []), ...(b?.fields ?? [])] } : {}),
    ...(named ? { named } : {}),
  };
}

/** 文言の義務（texts・fields）の数（同じ文言も数える） */
function createWords(c: CreateSpec | undefined): number {
  return (c?.texts?.length ?? 0) + (c?.fields?.length ?? 0);
}

/**
 * 1 つの節の追加で、文言の義務を持つ要素の数（P1-A-004 の 10 回目）。数を 1 つに決めた追加なら 1。2 つ以上ありうる追加
 * の文言は、それぞれの要素のものか 1 つの要素のものか読めないので 2（2 つ以上）。文言がなければ 0
 */
function wordedEntities(c: CreateSpec | undefined): number {
  if (!createWords(c)) return 0;
  return c?.named ?? (createCount(c).max === 1 ? 1 : 2);
}

/** 足す要素に文言の義務を付ける（義務を持つ要素の数も決める。10 回目） */
function withWords(
  c: CreateSpec | undefined,
  words: { texts?: string[]; fields?: CreateSpec['fields'] },
): CreateSpec {
  const next: CreateSpec = {
    ...(c ?? {}),
    ...(words.texts?.length ? { texts: [...(c?.texts ?? []), ...words.texts] } : {}),
    ...(words.fields?.length ? { fields: [...(c?.fields ?? []), ...words.fields] } : {}),
  };
  delete next.named;
  return createWords(next) ? { ...next, named: createCount(next).max === 1 ? 1 : 2 } : next;
}

/**
 * 追加の決まりが、足す要素ごとの結び付け（どの文言がどの要素のものか）を失っているか（P1-A-004 の 9 回目）。文言の決まり
 * （texts）は、足した要素全体の文言の和で確かめる。足す要素が 2 つ以上ありうるときに、文言が 2 つ以上あるか、種類（どの
 * 種類でもの枠を含む）が 2 つ以上あると、和を満たしても要素ごとの結び付けは満たさない（「「Alpha」のよくある質問と「Beta」の
 * 特長」の入れ替え、「「Alpha」のよくある質問と部品 1 つ」の文言を別の部品に置く、1 つの要素に 2 つの名前を入れる）。
 * 種類が 1 つで文言が 1 つなら、和と同じ（「「Alpha」のよくある質問と、よくある質問をもう 1 つ」）。行き先（メニューの
 * 項目）は行き先ごとの数（byType）で保つ。
 *
 * 10 回目：文言の義務は、違う文言の数・種類の数だけでは数えない。文言の義務を持つ要素が 2 つ以上なら（同じ文言の 2 つの
 * 節「「Alpha」という FAQ と「Alpha」という FAQ」、2 つ以上を足す節の名前「「Alpha」という FAQ を 2 つ」）、和を満たす
 * 1 つの要素で、ほかの要素の義務まで満たしたことにしてしまうので確かめる。項目の文言（fields）も同じに数える。足す要素が
 * 1 つだけなら、すべての義務はその要素のものなので和と同じ
 */
export function createBindingLost(c: CreateSpec): boolean {
  const words = createWords(c);
  if (!words) return false;
  const most = createCount(c).max;
  if (most !== null && most <= 1) return false;
  if (wordedEntities(c) >= 2) return true;
  const kinds = Object.keys(c.byType ?? {}).length;
  return words >= 2 || kinds >= 2;
}

/**
 * 頼まれた操作の義務（消す・足す・動かす・頼まれた値）が、明示の禁止（顔ぶれの追加・削除の禁止・守る並び）・守る値・
 * 消さない部品と両立しないか（P1-A-004 の 9 回目の不変条件 6）。両立しなければ、どの出力も契約に合わない
 */
export function obligationConflict(c: EditContract): boolean {
  const forbids = (path: string, op: 'add' | 'remove', types: string[] | null) =>
    c.membershipGuards.some(
      (g) =>
        g.path === path &&
        g.forbid.includes(op) &&
        (!g.types || types === null || types.some((t) => g.types!.includes(t))),
    );
  const guardPaths = c.guards.map((g) => g.path);
  // What isn't there can't be lost: a section without a picture can go while the pictures are kept
  const valued = c.guards.filter((g) => g.value !== null).map((g) => g.path);
  for (const m of c.membership) {
    const arr = m.path.slice(0, -2);
    if (m.mode === 'remove' && m.mustRemove?.length) {
      if (forbids(m.path, 'remove', null)) return true;
      for (const id of m.mustRemove) {
        const el = `${arr}[${id}]`;
        if (c.visible.includes(el) || c.protectSections.includes(id)) return true;
        if (valued.some((g) => g === el || g.startsWith(`${el}.`))) return true;
      }
    }
    if (m.mode === 'add' && m.create) {
      const types = Object.keys(m.create.byType ?? {}).filter((t) => t !== ANY_TYPE);
      const untyped = !types.length || ANY_TYPE in (m.create.byType ?? {});
      if (forbids(m.path, 'add', untyped ? null : types)) return true;
    }
    if (m.mode === 'reorder' && c.orderGuards.some((o) => o.path === m.path)) return true;
  }
  // 位置の決まり（動かす・足す位置）と、守る並び
  for (const r of c.positions)
    if (r.ids !== null && c.orderGuards.some((o) => o.path === `pages[${r.page}].sections[]`))
      return true;
  // 頼まれた値（表示・数値・リンク先）・付け外しのパスが、守る値の中
  const inGuard = (p: string) => guardPaths.some((g) => p === g || p.startsWith(`${g}.`));
  if (c.values.some((v) => v.required && inGuard(v.path))) return true;
  if (c.presence.some((r) => inGuard(r.path))) return true;
  // 隠すように頼まれた部品が、消さない・隠さない部品
  if (
    c.values.some(
      (v) =>
        v.required &&
        v.expect.kind === 'bool' &&
        v.expect.value &&
        c.visible.some((s) => v.path.startsWith(`${s}.layout.`)),
    )
  )
    return true;
  return false;
}

function prohibitionConflictQuestion(): Record<Loc, string> {
  return {
    ja: '依頼の中で、頼まれた変更（追加・削除・移動・値）が、別の部分で禁止されています。どちらを優先するか決めて、もう一度依頼してください。',
    en: 'Part of the request asks for a change (adding, removing, moving or a value) that another part forbids. Decide which one applies and ask again.',
    ko: '요청의 한 부분에서 요청한 변경(추가·삭제·이동·값)을 다른 부분에서 금지했습니다. 어느 쪽을 따를지 정해서 다시 요청해 주세요.',
  };
}

/**
 * 要素を足す契約で、依頼の新しい文言（文書のどこにもない、かっこの文言の最初の読み・名前）のうち、契約の決まりに残って
 * いないもの（P1-A-004 の 10 回目）。要素を足さない契約は対象にしない（空の配列）
 */
export function droppedWording(intent: EditIntent, c: EditContract, doc: SiteDocument): string[] {
  if (!c.membership.some((m) => m.mode === 'add' && m.create)) return [];
  const kept = new Set(
    [
      ...c.literals.flatMap((l) => l.values),
      ...c.membership.flatMap((m) => [
        ...(m.create?.texts ?? []),
        ...(m.create?.fields ?? []).map((f) => f.value),
      ]),
    ].map(norm),
  );
  const values = JSON.stringify(c.values);
  const existing = new Set(allStrings(doc).map(quoted));
  const wanted = [
    ...intent.literals.filter((l) => l.quoted && l.values.length).map((l) => l.values[0]!),
    ...intent.references,
  ];
  return [...new Set(wanted)].filter(
    (v) =>
      !existing.has(quoted(v)) &&
      !kept.has(norm(v)) &&
      !values.includes(JSON.stringify(v).slice(1, -1)) &&
      !targetNamed(v, c, doc),
  );
}

/**
 * Every object of an add verb with two or more objects ("an item and a button") has its own rule in the contract. A section that
 * receives the others is no addition. Different counts ("two items and a button") can't be bound to the parts
 */
function additionsKept(intent: EditIntent, c: EditContract): boolean {
  if (c.permit === null) return true;
  const list = intent.additions.filter(
    (a) => a.kind !== 'section' || !intent.ownerTypes.includes(a.type),
  );
  if (new Set(list.map((a) => a.count)).size > 1) return false;
  const adds = c.membership.filter((m) => m.mode === 'add');
  const sections = adds.filter((m) => m.path.endsWith('.sections[]'));
  const inItem = adds.some((m) => /\.(?:items|rows)\[\]$/.test(m.path));
  return list.every((a: Addition) => {
    if (a.kind === 'page') return adds.some((m) => m.path === 'pages[]');
    if (a.kind === 'section')
      return sections.some((m) => {
        const types = m.create?.byType;
        return !types || a.type in types || ANY_TYPE in types;
      });
    const f = a.field;
    if (f === 'cta' || isCta(f))
      return (
        c.presence.some((r) => r.mode === 'add' && CTA_SLOT.test(r.path)) ||
        c.permit!.some((p) => CTA_LEAF.test(p))
      );
    return (
      // The title, text and image of a new item are parts of that item
      (inItem && ['heading', 'subheading', 'body', 'image'].includes(f)) ||
      adds.some((m) => fieldsOfPath(m.path).includes(f)) ||
      c.presence.some((r) => r.mode === 'add' && fieldsOfPath(r.path).includes(f)) ||
      c.permit!.some((p) => fieldsOfPath(p).includes(f))
    );
  });
}

const CTA_SLOT = /\.(?:primaryCta|secondaryCta|primary|secondary)$/;
const CTA_LEAF = /\.(?:primaryCta|secondaryCta|primary|secondary)\.(?:label|action)$/;

/**
 * What the request says about a button that is added or changed, and the contract doesn't hold: the wording of a new button, and
 * the page a button links to (feedback 3). Without a rule for them, a button with another label or link would be accepted
 */
function droppedButtonPart(intent: EditIntent, c: EditContract, doc: SiteDocument): Asked | null {
  if (c.permit === null || intent.broad) return null;
  const added = c.presence.some((r) => r.mode === 'add' && CTA_SLOT.test(r.path));
  const section = c.membership.some((m) => m.mode === 'add' && m.path.endsWith('.sections[]'));
  // The button of a form has a label and no link
  const changed = c.permit.some((p) => CTA_LEAF.test(p) || /\.submitLabel$/.test(p));
  if (!added && !section && !changed) return null;
  const rules = JSON.stringify([c.values, c.membership.map((m) => m.create?.fields ?? [])]);
  const targets = c.membership.flatMap((m) => m.create?.navTargets ?? []);
  for (const r of intent.pageRefs.filter((x) => x.role === 'destination')) {
    const pages = pagesFor(r, doc);
    if (pages.length !== 1) return linkPageQuestion(r.text, pages);
    const id = pages[0]!.id;
    if (!targets.includes(id) && !rules.includes(id) && !linksThere(c.permit, id, doc))
      return buttonPartsQuestion(added, doc);
  }
  for (const v of intent.linkNames)
    if (!targetNamed(v, c, doc)) {
      const found = actionOf(v, doc) ?? namedTarget(v, undefined, doc);
      return isAsked(found) ? found : buttonPartsQuestion(added, doc);
    }
  if (!added) return null;
  const kept = new Set(c.literals.flatMap((l) => l.values).map(norm));
  const lost = [
    ...intent.literals.filter((l) => l.quoted).map((l) => l.values[0]!),
    ...intent.references,
  ].filter(
    (v) =>
      !kept.has(norm(v)) &&
      !rules.includes(JSON.stringify(JSON.stringify(v).slice(1, -1)).slice(1, -1)) &&
      !targetNamed(v, c, doc),
  );
  return lost.length ? buttonPartsQuestion(true, doc) : null;
}

/** "The button that links to the product page": every button that may change links to this page now, so the words describe it */
function linksThere(permit: string[], pageId: string, doc: SiteDocument): boolean {
  const buttons = permit.filter((p) => CTA_LEAF.test(p)).map((p) => p.replace(/\.\w+$/, ''));
  return (
    buttons.length > 0 &&
    buttons.every(
      (b) => stableJson(valueAt(doc, `${b}.action`)) === stableJson({ type: 'page', pageId }),
    )
  );
}

/** The quoted wording is the address, or the name of the page or section, that the contract already requires as the link */
function targetNamed(v: string, c: EditContract, doc: SiteDocument): boolean {
  const links = new Set<unknown>([
    ...c.values.map((r) => (r.expect as { value?: unknown }).value),
    ...c.membership.flatMap((m) =>
      (m.create?.fields ?? []).filter((f) => f.field === 'ctaAction').map((f) => f.value),
    ),
  ]);
  const named = [
    actionOf(v, doc),
    ...pagesFor(quotedPage(v), doc).map((p) => ({ type: 'page', pageId: p.id })),
    ...doc.pages.flatMap((p) =>
      p.sections
        .filter((s) => quoted((s.props as { heading?: unknown }).heading) === quoted(v))
        .map((s) => ({ type: 'section', sectionId: s.id })),
    ),
  ];
  return named.some((x) => !!x && links.has(stableJson(x)));
}

/** Label and link of a button couldn't both be read. The example works on this site: it names one of its pages */
function buttonPartsQuestion(added: boolean, doc: SiteDocument): Asked {
  const page = (doc.pages.find((p) => p.kind !== 'home') ?? doc.pages[0]!).title;
  return {
    reason: 'button_parts_unresolved',
    question: added
      ? {
          ja: `足すボタンの文言とリンク先を、はっきり読み取れませんでした。文言を「」で囲み、リンク先のページと一緒に 1 つの文に書いて、もう一度依頼してください（例：「詳しく見る」というボタンを追加して、「${page}」のページにリンクして）。`,
          en: `The label and the link of the new button couldn't be read clearly. Put the label in quotes, name the page it links to in the same sentence, and ask again. For example: Add a button "See more" linking to the "${page}" page.`,
          ko: `추가할 버튼의 문구와 링크를 정확히 읽지 못했습니다. 문구를 따옴표로 감싸고 연결할 페이지와 함께 한 문장으로 적어서 다시 요청해 주세요(예: "자세히 보기"라는 버튼을 추가하고 "${page}" 페이지로 연결해 주세요).`,
        }
      : {
          ja: `ボタンのリンク先の変更を、ほかの変更と一緒に読み取れませんでした。リンク先の変更だけを、別に依頼してください（例：ボタンのリンク先を「${page}」のページに変えて）。`,
          en: `The change of the button link couldn't be read together with the other change. Ask for the link separately. For example: Change the button link to the "${page}" page.`,
          ko: `버튼 링크 변경을 다른 변경과 함께 읽지 못했습니다. 링크 변경만 따로 요청해 주세요(예: 버튼 링크를 "${page}" 페이지로 바꿔 주세요).`,
        },
  };
}

/** 文書の中のすべての文字列 */
function allStrings(v: unknown, depth = 0): string[] {
  if (typeof v === 'string') return [v];
  if (depth > 12 || !v || typeof v !== 'object') return [];
  return Object.values(v as Record<string, unknown>).flatMap((x) => allStrings(x, depth + 1));
}

/**
 * 述語のない文言の句（「제목이 "알파"인」。10 回目）：操作（足す・消す・並べ替え）も、作り変える言葉も、置き換えの形
 * （「…を「…」に」「to "…"」）もない節の、項目を推し量った文言
 */
function verblessWording(i: EditIntent): Literal[] {
  if (i.structure.length) return [];
  return i.literals.filter((l) => l.field && l.placed === false && l.verbal === false);
}

function createBindingQuestion(): Record<Loc, string> {
  return {
    ja: '依頼の中で、いくつかの追加の決まり（足すものの種類・文言・場所・行き先）を、どの追加に当てるか決まりません。追加を分けて、1 つずつ依頼してください（文言は「「…」という見出しのよくある質問を 1 つ追加」のように、足すもの 1 つごとに書いてください）。',
    en: 'The request has several additions, and it isn\'t clear which kind, wording, place or destination belongs to which one. Split the additions and ask one at a time (give the wording for one new item per request, for example: Add one FAQ section with the heading "…").',
    ko: '요청에 여러 추가가 있어, 어떤 종류·문구·위치·연결 대상이 어느 추가에 해당하는지 정할 수 없습니다. 추가를 나누어 하나씩 요청해 주세요(문구는 "…" 제목의 자주 묻는 질문 섹션을 하나 추가해 주세요처럼 추가할 것 하나마다 적어 주세요).',
  };
}

/** 頼まれた数のボタンを、その部品に足せない（P1-C-004） */
function tooManyButtonsQuestion(want: number, free: number): Record<Loc, string> {
  return {
    ja: `依頼ではボタンを ${want} つ足すように書かれていますが、この部品に足せるボタンはあと ${free} つです。足す数か部品を決めて、もう一度依頼してください。`,
    en: `The request asks for ${want} buttons, but this section only has room for ${free} more. Choose how many to add, or another section, and ask again.`,
    ko: `요청에는 버튼을 ${want}개 추가하라고 되어 있지만 이 섹션에는 ${free}개만 더 추가할 수 있습니다. 추가할 개수나 섹션을 정해서 다시 요청해 주세요.`,
  };
}

function literalConflictQuestion(values: string[]): Record<Loc, string> {
  return {
    ja: `依頼では、同じ項目に違う新しい文言（${values.map((v) => `「${v}」`).join('と')}）が書かれています。どちらにするか決めて、もう一度依頼してください。`,
    en: `The request gives different new wording for the same field (${values.map((v) => `"${v}"`).join(' and ')}). Choose one and ask again.`,
    ko: `요청에 같은 항목에 서로 다른 새 문구(${values.map((v) => `"${v}"`).join(', ')})가 적혀 있습니다. 하나를 정해서 다시 요청해 주세요.`,
  };
}

/**
 * 1 つの節（または節に分けない依頼）の契約. `names`: the sections that the request changes by another word than a type, already looked
 * up (`input.focus`). They are the only ones that may change. `within`: the same with the ones that receive what it adds
 */
function resolveContract(
  read: EditIntent,
  input: ContractInput,
  names: ReadonlySet<string> | null = null,
  within = names,
): ContractResult {
  const { doc, responseLocale: loc } = input;
  // 0. A section named by another word than its type ("お客様の声に項目を追加して", "Delete the testimonials section"): the contract is the one of
  //    the section that has this name. No other section takes its place, and no section is made in it (P1-C-001)
  if (read.ownerNames.length || read.targetNames.length) {
    const found = ownersByName(read, input);
    if (found && read.ownerNames.length && addsSection(read)) {
      const q = sectionInSectionQuestion(read, found.name);
      return { reason: q.reason, question: q.question[loc] };
    }
    if (found && 'question' in found)
      return { reason: found.reason, question: found.question[loc] };
    const rest = { ...read, ownerNames: [], targetNames: [] };
    if (!found) return resolveContract(rest, input);
    const receives = read.ownerNames.length > 0;
    const all = (types: SectionKind[]) =>
      types.length ? [...new Set([...types, ...found.types])] : types;
    const ids = new Set(found.focus.map((ref) => ref.slice('section:'.length)));
    return resolveContract(
      {
        ...rest,
        ...(receives ? { plainSection: 'owner' as const } : {}),
        sectionTypes: all(read.sectionTypes),
        ownerTypes: all(read.ownerTypes),
      },
      { ...input, focus: found.focus },
      receives ? null : ids,
      ids,
    );
  }
  // 足す部品の説明の項目（「見出しが「…」のよくある質問を足して」の見出し）は、今ある項目の変更にしない（P1-A-004 の 7 回目）
  const intent = selectedReference(dropDescriptors(read), input.userScope);
  // かっこのない新しい文言があるか、文言の項目を名指ししてかっこを使っていなければ、かっこで囲むように頼む（区切りが
  // 決まらないことが、確かめる理由のことが多い）
  const quoteHint: Record<Loc, string> = {
    ja: '新しい文言は「」で囲んで書いてください（例：見出しを「…」に変えて）。',
    en: 'Put the new wording in quotes (for example: Change the heading to "…").',
    ko: '새 문구는 따옴표로 감싸 주세요(예: 제목을 "…"로 바꿔 주세요).',
  };
  const needsQuotes = (reason: string) =>
    (intent.inferredLiterals.length > 0 || (WORDING_REASONS.has(reason) && !intent.hasQuoted)) &&
    [...intent.modify, ...intent.unresolved, ...intent.keep].some((f) =>
      ['heading', 'subheading', 'body', 'ctaLabel'].includes(f),
    );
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
        : needsQuotes(reason)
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
  // 変えないように頼まれたページ：名前・種類で 1 つに決まらなければ確かめる（守れない約束で推論しない。7 回目）
  const keepPages: string[] = [];
  for (const r of intent.pageRefs.filter((x) => x.role === 'keep')) {
    const ps = pagesFor(r, doc);
    if (ps.length !== 1) {
      const q = pageRefQuestion(r.text, ps);
      return ask(q.reason, q.question);
    }
    keepPages.push(ps[0]!.id);
  }
  const guarded = protectGuards(doc, intent.keep, protectSections, keepPages, intent);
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
  // 「URL を変えて」：ページの URL かボタンのリンク先か決まらない（P1-A-004 の 7 回目）
  if (intent.urlAmbiguous)
    return ask('url_ambiguous', {
      ja: '依頼の「URL」が、ページの URL（アドレス）のことか、ボタンのリンク先のことか決まりません。「ページの URL を…に」「ボタンのリンク先を…に」のように書いて、もう一度依頼してください。',
      en: 'It isn\'t clear whether "URL" means the page URL (its address) or a button link. Say "the page URL" or "the button link" and ask again.',
      ko: '요청의 "URL"이 페이지 주소인지 버튼 링크인지 알 수 없습니다. "페이지 주소를 …로" 또는 "버튼 링크를 …로"처럼 적어서 다시 요청해 주세요.',
    });
  // 明示した禁止（足さない・消さない・動かさない・隠さない。P1-A-004 の 7 回目）
  const banned = prohibitRules(doc, intent.prohibit);
  const base = {
    restricted: restricted || intent.prohibit.length > 0,
    devices,
    protect: intent.keep,
    protectSections,
    guards: guarded.guards,
    orderGuards: [...guarded.order, ...banned.order],
    translationGuards: guarded.translations,
    visible: [...new Set([...guarded.visible, ...banned.visible])],
    fields: intent.modify,
    membershipGuards: banned.membershipGuards,
    prohibitNew: banned.prohibitNew,
    prohibitRemoved: banned.prohibitRemoved,
  };
  // 同じ項目に違う新しい文言（「見出しを「Alpha」に … 「Beta」に」）：どちらか確かめる（文言の検査を外さない）
  for (const f of new Set(intent.literals.map((l) => l.field).filter((x): x is FieldKind => !!x))) {
    const ls = intent.literals.filter((l) => l.field === f);
    const placed = ls.filter((l) => l.placed);
    const vals = [...new Set((placed.length ? placed : ls).map((l) => norm(l.values[0])))];
    if (vals.length > 1)
      return ask(
        'literal_conflict',
        literalConflictQuestion((placed.length ? placed : ls).map((l) => l.values[0]!)),
      );
  }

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

  // 2. 変える項目のない依頼。禁止だけを書いた依頼（足さない・消さない・動かさない）も同じ（ほかは何でも変えてよい契約にしない）
  const nothingNamed =
    !intent.modify.length && !intent.broad && !intent.structural && !intent.addPage;
  if (nothingNamed && intent.unresolved.length && !allowed)
    return ask('unresolved', unresolvedQuestion(intent.unresolved));
  if (
    nothingNamed &&
    !allowed &&
    (restricted || intent.prohibit.length > 0) &&
    !intent.changeText.trim()
  )
    if (!restricted && intent.prohibit.every((p) => !p.ops.includes('add')))
      // "いらない部品を削除して", "Remove the sections we don't need" can be read as a ban as well: the question fits both
      return ask('protect_only', {
        ja: '何を変えるのか、読み取れませんでした。変えるものを名前で書いて、もう一度依頼してください（例：「特長の部品を削除して」「見出しを「…」に変えて」）。',
        en: 'It isn\'t clear what should change. Name it and ask again (for example: Remove the features section, or: Change the heading to "…").',
        ko: '무엇을 바꿀지 알 수 없습니다. 바꿀 것을 이름으로 적어서 다시 요청해 주세요(예: 특징 섹션을 삭제해 주세요, 제목을 "…"로 바꿔 주세요).',
      });
    else
      return ask('protect_only', {
        ja: '依頼には変えないものだけが書かれています。何をどう変えますか？ 変える項目と新しい内容を書いて、もう一度依頼してください。',
        en: 'The request only says what to keep. What should change? Name the field and the new content, and ask again.',
        ko: '요청에는 바꾸지 않을 것만 적혀 있습니다. 무엇을 어떻게 바꿀까요? 바꿀 항목과 새 내용을 적어서 다시 요청해 주세요.',
      });

  // 2b. "見出しを青くして", "Make the button bigger": a text has no color and no size of its own that the AI could change. Its wording must
  //     not change in place of them
  if (
    intent.modify.length &&
    intent.modify.every((f) => TEXT_FIELDS.includes(f)) &&
    !intent.structural &&
    (COLOR_RESULT.test(intent.changeText) ||
      SIZE_RESULT.test(intent.changeText) ||
      intent.literals.some((l) => !l.quoted && l.values.some((v) => LOOK_ONLY.test(v.trim()))))
  )
    return ask('look_by_hand', lookQuestion(intent.modify, input.userScope));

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
        en: `It isn't clear whether the new wording is "${full}", or "${short}" with the ${tail.replace(/^\s*(?:and|&|plus)\s+(?:the\s+)?/i, '')} changed separately.`,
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
  const values: ValueRule[] = [];
  const positions: PositionRule[] = [];
  let target: EditContract['target'] = null;

  // 2b. The place of what is added must be one place (P1-C-006): "in the middle", "at the top and at the bottom" and a reference
  //     that isn't a section are asked about, not dropped
  const adds = intent.addPage || intent.structure.includes('add');
  if (adds && intent.unclearPlace) return ask('place_unclear', placeQuestion(intent, adds));

  // 2c. "Add a description to each item": nothing is added to the list, and what an item holds is changed, not added (P1-C-001)
  if (adds && intent.intoItem && !addsSection(intent))
    return ask('part_in_item', intoItemQuestion());

  // 3. ページの追加：新しいページとメニューの末尾の項目だけ（既存のページ・メニューの項目は変えない）
  if (intent.addPage && oneDevice) return ask('device_unrepresentable', deviceQuestion(oneDevice));
  if (intent.addPage) {
    if (allowed)
      return ask('add_page_allowed_paths', {
        ja: '変えてよい項目を指定した依頼では、新しいページを追加できません。項目の指定を外して、もう一度依頼してください。',
        en: "A new page can't be added when the fields to change are specified. Clear the field selection and ask again.",
        ko: '바꿀 항목을 지정한 요청에서는 새 페이지를 추가할 수 없습니다. 항목 지정을 해제하고 다시 요청해 주세요.',
      });
    // A new page and its menu item go to the end. Another place can't be kept
    if (intent.destination === 'first' || intent.ordinal || intent.positions.length)
      return ask('place_unsupported', placeUnsupportedQuestion('page', intent, input));
    // 足すページの種類と数（「事例のページを 1 つ」）と、足したページごとのメニューの末尾の項目（P1-A-004 の 7 回目）
    const q = { min: intent.quantity.min, max: intent.quantity.max };
    const kinds = [
      ...new Set(intent.pageRefs.filter((r) => r.role === 'created' && r.kind).map((r) => r.kind!)),
    ];
    const count = {
      min: q.min * Math.max(1, kinds.length),
      max: q.max === null ? null : q.max * Math.max(1, kinds.length),
    };
    // 名指しした新しいページの名前（「「施工事例」というページを追加」）は、足したページの中にある
    const names = unboundWording(intent, literals, new Set(siteWording(doc).map(norm)), [
      'pageTitle',
    ]);
    return {
      contract: deepFreeze({
        ...base,
        kind: 'paths',
        permit: [],
        membership: [
          {
            path: 'pages[]',
            mode: 'add',
            create: {
              ...(kinds.length ? { byType: Object.fromEntries(kinds.map((k) => [k, q])) } : {}),
              count,
              nav: true,
              ...(names.length ? { texts: names, named: count.max === 1 ? 1 : 2 } : {}),
            },
          },
          {
            path: 'navigation.items[]',
            mode: 'add',
            create: { count, appendOnly: true, navForAdded: true },
          },
        ],
        presence: [],
        literals: [],
        target: null,
        current: {},
        values: [],
        positions: [],
      }),
    };
  }

  // 3b. A section to add and an existing section that should receive it ("Add a FAQ section to the features section"): a
  //     section can't hold another one, so ask for the place, or for the part to add (P1-C-001)
  if (hasOwner(read) && addsSection(read)) {
    const q = sectionInSectionQuestion(read);
    return ask(q.reason, q.question);
  }

  // 4. 名指しした部品（部品の種類・今の文言）で、範囲の中の部品を絞る。変える節で名指しした部品の種類が選んだ範囲に
  //    なければ、ほかの部品で代えずに確かめる（「メインビジュアルだけ動かして」で問い合わせのページのフォームを動かさない。
  //    P1-A-004 の 6 回目）
  const namedTypes = intent.sectionTypes.filter((t) => !intent.unresolvedSections.includes(t));
  // （足すだけの依頼の、足す部品の種類は、これから足す部品なので数えない。項目の足し先の種類は数える（P1-C-001）。足す・動かす
  // などを併せた依頼は確かめる）
  const addOnly = intent.structure.length > 0 && intent.structure.every((s) => s === 'add');
  const missingTypes = namedTypes.filter(
    (t) =>
      !(addOnly && intent.createdTypes.includes(t)) && !comps.some((c) => c.section.type === t),
  );
  if (missingTypes.length && comps.length)
    return ask('section_not_found', missingSectionQuestion(missingTypes, input.focus ?? [], doc));
  const named = narrow(comps, intent, !!names);

  // 5. 文言の項目（見出し・小見出し・本文・ボタン）：決まった 1 つの部品の項目だけ
  const text = intent.modify.filter((f) => TEXT_FIELDS.includes(f));
  const families = intent.modify.filter((f) => !TEXT_FIELDS.includes(f));
  const itemsComp =
    families.includes('items') && !intent.broad
      ? named.list.filter((c) => hasItems(c.section))
      : [];
  // 文言の項目の操作の向き（P1-A-004 の 7 回目）：移動・非表示・再表示は文言の項目にはない（部品ごとの操作で表す）
  for (const f of [...text, ...(text.some(isCta) ? (['cta'] as const) : [])]) {
    const bad = (intent.fieldOps[f] ?? []).find(
      (k) => k === 'move' || k === 'hide' || k === 'show',
    );
    if (bad) {
      const q = opUnsupported(f === 'cta' ? 'cta' : f, bad);
      return ask(q.reason, q.question);
    }
  }
  // The same as 2b for a place that something is moved to. A field that can't be moved is asked about first (above)
  if (intent.unclearPlace) return ask('place_unclear', placeQuestion(intent, adds));
  // 文言の項目の追加（ボタンを除く）：ない項目を足すだけ。今ある項目への「追加」は確かめる（書き換えにしない）
  const addingText = text.filter((f) => !isCta(f) && (intent.fieldOps[f] ?? []).includes('add'));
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
          // 足すボタンの場所の候補（主・副）：頼まれた数だけ足す（1 つの組。9 回目。数は P1-C-004）
          presence: ctaAddable(input.doc, c).map((k) => ({
            path: `props.${k}`,
            mode: 'add',
            group: 'cta',
            count: { min: intent.quantity.min, max: intent.quantity.max },
          })),
        };
      if (removing(f))
        return {
          paths: [],
          presence: pathsOf(f, c).map((p) => ({ path: p, mode: 'remove' })),
        };
      if (addingText.includes(f))
        return {
          paths: [],
          presence: pathsOf(f, c)
            .filter((p) => valueAt(c.section, p) === undefined)
            .map((p) => ({ path: p, mode: 'add' })),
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
      if (!cands.length && addingText.length) {
        const filled = named.list.filter((c) =>
          addingText.every(
            (f) =>
              pathsOf(f, c).length &&
              pathsOf(f, c).every((p) => valueAt(c.section, p) !== undefined),
          ),
        );
        if (filled.length) {
          const q = alreadyQuestion(addingText[0]!, 'present');
          return ask(q.reason, q.question);
        }
      }
      if (cands.length !== 1)
        return cands.length > 1
          ? ask('ambiguous_target', whichQuestion(text, cands))
          : ask('field_not_found', notFoundQuestion(text, areaOf(named, input.focus), doc));
      chosen = cands;
      // ボタンの文言・リンク先の「追加」（ボタンそのものの追加ではない）：今あるボタンには文言・リンク先がいつもある。
      // リンク先は、行き先（ページの名指し・URL・メール・電話）が書かれていれば、その値への書き換えとして読む（値を確かめる）。
      // 文言の追加・行き先のないリンクの追加は、今の値を黙って書き換えないように確かめる（P1-A-004 の 7 回目の行列）
      if (ctaKind === 'add' && !ctaWhole && ctaObjectsPresent(cands[0]!.section).length) {
        const hasDestination =
          intent.pageRefs.some((r) => r.role === 'destination') ||
          intent.literals.some(
            (l) => l.field === 'ctaAction' && l.values.some((v) => !!actionOf(v, input.doc)),
          );
        const part = text.find((f) => f === 'ctaLabel' || (f === 'ctaAction' && !hasDestination));
        if (part) {
          const q = alreadyQuestion(part, 'present');
          return ask(q.reason, q.question);
        }
      }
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
    // 限定した依頼（「本文だけ削除」）では、部品ごとの削除で代えない（見出しも消えるため。確かめる。P1-A-004 の 7 回目）
    const removesTextSection =
      !restricted &&
      intent.structure.includes('remove') &&
      !!target &&
      chosenSection?.type === 'text' &&
      text.includes('body') &&
      text.every((f) => f === 'body' || f === 'heading');
    // 足すボタンの数（P1-C-004）：部品に足せる数より多ければ確かめる。2 つ以上足すボタンの文言・リンク先は、どのボタンの
    // ものか表せないので確かめる（足す部品の文言と同じ決まり。P1-A-004 の 10 回目）
    if (ctaKind === 'add')
      for (const c of chosen) {
        const slots = text.filter(isCta).flatMap((f) => grantOf(f, c).presence);
        const n = slots[0]?.count;
        if (!n) continue;
        const free = new Set(slots.map((r) => r.path)).size;
        if (n.min > free) return ask('too_many_buttons', tooManyButtonsQuestion(n.min, free));
        if (
          n.max !== 1 &&
          (intent.references.length > 0 ||
            intent.linkNames.length > 0 ||
            intent.literals.some((l) => !l.field || isCta(l.field)) ||
            intent.pageRefs.some((r) => r.role === 'destination'))
        )
          return ask('create_binding_unresolved', createBindingQuestion());
      }
    for (const c of chosen)
      for (const f of text) {
        const g = grantOf(f, c);
        for (const p of g.paths) permit.push(`${sectionBase(c)}.${p}`);
        for (const r of g.presence) {
          // The label and the link of a new button name the same place: one rule
          if (presence.some((x) => x.path === `${sectionBase(c)}.${r.path}` && x.mode === r.mode))
            continue;
          // 削除：部品の型で表せない削除（必須の項目：ボタンの文言・リンク先、メインビジュアルの見出し、CTA の部品の
          // 主ボタン）は確かめる（ほかの項目・親の項目全体の書き換えで代えない）。本文の部品の本文は、部品ごとの削除で表せる
          if (r.mode === 'remove' && !removable(input.doc, c, r.path) && !removesTextSection)
            return ask('field_required', requiredQuestion(f, ctaWhole && isCta(f)));
          presence.push({
            path: `${sectionBase(c)}.${r.path}`,
            mode: r.mode,
            ...(r.group ? { group: `${sectionBase(c)}.${r.group}` } : {}),
            ...(r.count ? { count: r.count } : {}),
          });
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
    if (isAsked(got)) return ask(got.reason, got.question);
    permit.push(...got.permit);
    membership.push(...got.membership);
    presence.push(...got.presence);
    values.push(...got.values);
    positions.push(...got.positions);
  }

  // 7. 項目を名指ししない、追加・削除・移動・非表示（部品の単位）
  if (!intent.modify.length && intent.structural && (!intent.broad || names)) {
    const got = structurePaths(intent, named, pages, devices, doc, names);
    if (isAsked(got)) return ask(got.reason, got.question);
    if (got) {
      permit.push(...got.permit);
      membership.push(...got.membership);
      values.push(...got.values);
      positions.push(...got.positions);
    } else if (
      (restricted ||
        intent.addedBefore ||
        intent.structure.some((k) => k === 'add' || k === 'remove')) &&
      !allowed
    )
      // 追加・削除は、限定しない依頼でも、対象（足す種類・数・場所、消す部品）が決まらなければ確かめる（範囲を狭めない
      // 契約にしない。P1-A-004 の 7 回目の追加の監査 B）
      return ask('structure_target', structureQuestion(intent.structure));
  }

  /** "青くして", "Make it blue", without a field: the colors belong to the site, and the ones of a section are set by hand */
  const aboutColor =
    !intent.modify.length && !intent.structural && COLOR_RESULT.test(intent.changeText);
  const colorByHand = () =>
    ask(
      'outside_named_section',
      notInSectionQuestion(named.list, { ...intent, modify: ['theme'] }, input.userScope),
    );
  // 8. 限定した部品（「特長だけ明るくして」）：その部品の中だけ
  if (!intent.modify.length && !intent.structural && intent.exclusiveSections.length) {
    const list = named.narrowed ? named.list : [];
    if (!list.length) return ask('section_not_found', notFoundQuestion([], input.focus ?? [], doc));
    if (aboutColor) return colorByHand();
    // 部品の中身（props）だけ。並び・表示（layout）は部品の位置で、項目を名指ししない依頼では変えない（P1-A-004 の
    // 7 回目の行列：並び・表示は layout の依頼で、端末・向きを決めて許す）
    permit.push(...list.map((c) => `${sectionBase(c)}.props`));
  }
  // 8'. The same for a section with a name and no part of it ("Make the testimonials section shorter"): the request is about that
  //     section, so the contract is never the open one
  if (!intent.modify.length && !intent.structural && names) {
    if (aboutColor) return colorByHand();
    // "お客様の声を撤去して": what should happen to it isn't known
    if (!reworks(intent.changeText) && !intent.literals.length && !intent.references.length)
      return ask('structure_target', unresolvedQuestion([], idsOf(named.list)));
    const bases = named.list.map(sectionBase);
    permit.push(
      ...(oneDevice ? deviceScopePaths(doc, bases, oneDevice) : bases.map((b) => `${b}.props`)),
    );
  }

  // 8a. One rule per list, whatever part of the request it comes from (P1-C-006). A request that both adds a section and moves
  //     one has two rules on the same list: checking only one of them would accept a move in place of the addition
  {
    const combined = combineMembership(membership);
    if (isAsked(combined)) return ask(combined.reason, combined.question);
    membership.splice(0, membership.length, ...combined.rules);
  }
  // The place of what is added is in the contract, or is asked about: never dropped (P1-C-006)
  if (adds && !placeKept(intent, { membership, presence, positions }))
    return ask('place_unsupported', placeUnsupportedQuestion(placedPart(intent), intent, input));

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
  /** The request names sections, and neither the page nor the site is what changes */
  const ofSections = named.narrowed && !intent.broad && !intent.wholePage;
  const inSections = !!userBases?.length && userBases.every((b) => b.includes('.sections['));
  // 9. 範囲を狭めない依頼：項目も部品の単位の変更も名指ししない、または本当に広い依頼（限定しない・ほかは変えないと
  //    言わない）。限定した依頼で決まらなければ確かめる
  if (!resolved) {
    if (allowed) {
      permit = [];
    } else if (names) return ask('structure_target', structureQuestion(intent.structure));
    // "これを2番目に移動して", "Hide it" with a page selected: which section is meant isn't known
    else if (intent.structure.length && !intent.broad)
      return ask('structure_target', structureQuestion(intent.structure));
    else if (exclusiveRequest && !intent.unresolved.length)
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
    // "Bring the CTA section below the hero" with that section selected: it is named, or a place is, by a verb that wasn't read
    else if (intent.unreadName || intent.positions.length)
      return ask('unresolved_field', unresolvedQuestion([], idsOf(named.list)));
    else if (oneDevice) {
      // 端末だけを名指しした広い依頼（「スマホで見やすくして」）：選んだ範囲の、その端末の葉（並び・表示・3D のスマホの
      // 設定）だけ。範囲を狭めない契約にはしない（もう一方の端末を変えさせない。P1-A-004 の 6 回目）
      permit = deviceScopePaths(
        doc,
        ofSections ? named.list.map(sectionBase) : userBases,
        oneDevice,
      );
      if (!permit.length) return ask('device_unrepresentable', deviceQuestion(oneDevice));
    } else if (aboutColor && !intent.broad) {
      if (ofSections || inSections) return colorByHand();
      permit = ['theme.colors'];
    } else if (ofSections) {
      // "Make the hero stand out": it doesn't say what changes, but it says where. Nothing outside of these sections may change
      permit = named.list.map((c) => `${sectionBase(c)}.props`);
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
          values: [],
          positions: [],
        }),
      };
  }

  // 9b. What the request changes or adds is in the sections that it names: the colors, the menu and the 3D scene belong to no section
  if (within) {
    const inside = (p: string) => within.has(/\.sections\[([^\]]+)\]/.exec(p)?.[1] ?? '');
    const out = [
      ...permit.filter((p) => !inside(p)),
      ...presence.map((r) => r.path).filter((p) => !inside(p)),
      ...membership
        .filter((m) => !inside(m.path) && !m.ids?.every((id) => within.has(id)))
        .map((m) => m.path),
    ];
    if (out.length)
      return ask(
        'outside_named_section',
        notInSectionQuestion(named.list, intent, input.userScope),
      );
  }
  if (intent.siteOwners.length)
    return ask('outside_named_section', notInSectionQuestion([], intent, input.userScope));
  // "メインビジュアルを落ち着いた色にして": it is about the section, not about the colors of the site
  if (
    intent.modify.join() === 'theme' &&
    (ofSections || inSections) &&
    COLOR_RESULT.test(intent.changeText)
  )
    return ask('outside_named_section', notInSectionQuestion(named.list, intent, input.userScope));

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
    const keptPresence = presence.filter((r) => pathAllowed(r.path, abs));
    // 絞り込みで頼まれた変更を黙って落とさない（P1-A-004 の 9 回目）：指定と重ならない変えるパス・指定の外の付け外し・
    // 顔ぶれの変更（追加・削除・並べ替え。項目の指定では表せない）が残れば、その変更の義務を捨てずに確かめる
    const dropped = permit.filter(
      (p) => !abs.some((a) => pathAllowed(p, [a]) || pathAllowed(a, [p])),
    );
    const lost = [
      ...dropped,
      ...presence.filter((r) => !keptPresence.includes(r)).map((r) => r.path),
      ...membership.map((m) => m.path),
    ];
    presence = keptPresence;
    if ((inter.length || presence.length) && lost.length) {
      const touched = [...new Set(lost.flatMap((p) => fieldsOfPath(p)))];
      const named = touched.filter((f) => intent.modify.includes(f));
      const what = named.length ? named : touched;
      // 顔ぶれの変更（追加・削除・並べ替え）は項目の名前で書けないので、その呼び名を添える
      const part = (l: Loc) =>
        [labels(what, l), membership.length ? STRUCTURE_LABEL[l] : '']
          .filter(Boolean)
          .join(l === 'ja' ? '・' : ', ') || pathWords(lost, l);
      return ask('allowed_paths_excludes_request', {
        ja: `依頼の一部（${part('ja')}）は、ここでは変えられません。ここで変えられるのは「${pathWords(abs, 'ja')}」だけです。その部分を依頼から外すか、AIの欄で、選んだものを対象にして、もう一度依頼してください。`,
        en: `Part of the request (${part('en')}) can't be changed here, only the ${pathWords(abs, 'en')} can. Remove that part, or set the target in the AI panel to what you selected, and ask again.`,
        ko: `요청의 일부(${part('ko')})는 여기서 바꿀 수 없습니다. 여기서 바꿀 수 있는 것은 "${pathWords(abs, 'ko')}"뿐입니다. 그 부분을 요청에서 빼거나, AI 패널에서 대상을 선택한 것으로 하고 다시 요청해 주세요.`,
      });
    }
    if (!inter.length && !presence.length) {
      // 項目の名前がない依頼（顔ぶれの変更だけ）は、その呼び名で書く（空の名前の質問にしない。9 回目）
      const what = (l: Loc) =>
        labels(intent.modify, l) || (membership.length ? STRUCTURE_LABEL[l] : pathWords(lost, l));
      return ask('allowed_paths_mismatch', {
        ja: `依頼の${what('ja')}は、ここでは変えられません。ここで変えられるのは「${pathWords(abs, 'ja')}」だけです。AIの欄で、選んだものを対象にして、もう一度依頼してください。`,
        en: `The ${what('en')} in the request can't be changed here, only the ${pathWords(abs, 'en')} can. Set the target in the AI panel to what you selected, and ask again.`,
        ko: `요청한 ${what('ko')}은(는) 여기서 바꿀 수 없습니다. 여기서 바꿀 수 있는 것은 "${pathWords(abs, 'ko')}"뿐입니다. AI 패널에서 대상을 선택한 것으로 하고 다시 요청해 주세요.`,
      });
    }
    permit = inter;
    membership.length = 0;
  }

  // 12. 守る値は、変えてよいパス・項目の指定（allowedPaths）より強い：守る値の中のパスは変えてよいパスから外す。外して
  //     何も残らない、または名指しして削除する部品に守る値があるときは、推論せずに確かめる（守れない約束で推論しない）
  // （守る値のある部品の「消さない・隠さない」は、部品の中の別の項目の変更を妨げない）
  const guardedPaths = guarded.guards.map((g) => g.path);
  const before = permit.length;
  // 名指しして変えるように頼まれた項目のパスが、守る値の中で外れる（「見出しを変えて、見出しは変えないで」）ときは、
  // ほかの項目が残っても、その変更の義務を黙って捨てずに確かめる（広い依頼の許可が守る値で狭まるのは、そのまま。9 回目）
  const explicitGuarded =
    !intent.broad &&
    permit.some(
      (p) => pathAllowed(p, guardedPaths) && fieldsOfPath(p).some((f) => intent.modify.includes(f)),
    );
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
        (g) =>
          (pathAllowed(g.path, [r.path]) || pathAllowed(r.path, [g.path])) &&
          g.value !== null &&
          !(g.part && pathAllowed(g.part, [r.path])),
      ),
  );
  if (
    (before > 0 && !permit.length && !membership.length && !presence.length) ||
    explicitGuarded ||
    removesGuarded ||
    presenceGuarded
  )
    return ask('protect_conflict', {
      ja: `依頼で変える箇所は、変えないように頼まれた${labels(intent.keep, 'ja') || '部品'}に含まれています。変える項目と変えない項目を書き分けて、もう一度依頼してください。`,
      en: `What the request changes is part of the ${labels(intent.keep, 'en') || 'section'} that should stay unchanged. Say separately what to change and what to keep, and ask again.`,
      ko: `요청으로 바꿀 부분이 바꾸지 말라고 한 ${labels(intent.keep, 'ko') || '섹션'}에 포함되어 있습니다. 바꿀 항목과 그대로 둘 항목을 나누어 적어서 다시 요청해 주세요.`,
    });

  // 12.5 今の文言の名指し（「「資料請求」のボタン」。追加の監査 D）：範囲の中の部品・ページ・メニューにない文言は、ほかの
  //      対象で代えずに確かめる。足すだけの依頼の、文書にない文言（「「Contact us」ボタンを追加」）は、これから足すものの
  //      新しい文言：付け足す文言の葉が 1 つならその文言の検査に、足す要素（部品・項目・ページ）にはその中にあることの検査に
  //      する。どちらにも当てられなければ確かめる（違う文言を成功にしない。P1-A-004 の 7 回目の行列）
  {
    const domain = new Set(
      [
        ...comps.flatMap((c) => textsOf(c.section.props)),
        ...pages.flatMap((p) => [p.title, p.slug, ...textsOf(p.seo), ...textsOf(p.scene)]),
        ...siteWording(doc),
      ].map(quoted),
    );
    const kinds = [...Object.values(intent.fieldOps).flat(), ...intent.structure];
    const addingOnly = kinds.length > 0 && kinds.every((k) => k === 'add');
    // "「資料請求」の見出し": the title of a page or a label of the menu is no name of a section
    const inSections = new Set(comps.flatMap((x) => textsOf(x.section.props)).map(quoted));
    const ofSections =
      intent.modify.length > 0 && !intent.modify.some((f) => SITE_FIELDS.includes(f));
    const missed = intent.references.filter(
      (r) => !(ofSections ? inSections : domain).has(quoted(r)),
    );
    if (missed.length && !addingOnly) return ask('reference_not_found', referenceQuestion(missed));
    const fresh = addingOnly ? unboundWording(intent, literals, domain, MEMBER_WORDS) : [];
    // 足す部品の説明の項目（dropDescriptors で今ある項目の変更から外した項目。10 回目）
    const described = read.modify.filter((f) => !intent.modify.includes(f));
    // (The link of its button is handled below. A button that is named through its link has its label here)
    const describes = (x: FieldKind) =>
      x !== 'ctaAction' &&
      (described.includes(x) || (x === 'ctaLabel' && described.includes('ctaAction')));
    const descLits = literals.filter(
      (l) => l.field && describes(l.field) && !MEMBER_WORDS.includes(l.field),
    );
    // 項目の決まらない新しい文言が 1 つで、足す部品の説明の文言の項目が 1 つなら、その項目の文言（「見出しが「…」の
    // よくある質問」。依頼の文の、置き換えの形のない文言を節の変える項目 1 つに当てるのと同じ。10 回目）
    const describedText = described.filter((f) => TEXT_FIELDS.includes(f) && f !== 'ctaAction');
    if (!describedText.length && described.includes('ctaAction')) describedText.push('ctaLabel');
    if (fresh.length === 1 && !descLits.length && describedText.length === 1) {
      descLits.push({ field: describedText[0]!, values: [...fresh], quoted: true, placed: false });
      fresh.splice(0);
    }
    if (fresh.length) {
      const leaves = addedLeaves(presence);
      const adds = membership.filter((m) => m.mode === 'add');
      const field = leaves.length === 1 ? leafField(leaves[0]!) : null;
      if (field && fresh.length === 1 && !adds.length) {
        if (!literals.some((l) => l.field === field))
          literals.push({ field, values: fresh, quoted: true, placed: true });
      } else if (adds.length === 1 && !leaves.length) {
        adds[0]!.create = withWords(adds[0]!.create, { texts: fresh });
      } else if (adds.length > 1 && !leaves.length)
        // 2 つ以上の並びに足す依頼の新しい文言は、どの並びの要素の文言か結び付けられないので確かめる（9 回目）
        return ask('create_binding_unresolved', createBindingQuestion());
      else return ask('reference_not_found', referenceQuestion(fresh));
    }
    // 足す部品の説明の項目の文言（「見出しが「Alpha」のよくある質問を足して」の見出し。P1-A-004 の 10 回目）：今ある項目の
    // 変更から外した（dropDescriptors）項目の文言は、足す部品の、その項目の文言の義務にする（読んだ文言を捨てない）。足す
    // 並びが 1 つで、項目が文言の項目（見出し・小見出し・本文・ボタンの文言）なら付ける。付けられなければ確かめる
    if (descLits.length) {
      const adds = membership.filter((m) => m.mode === 'add');
      if (
        adds.length !== 1 ||
        descLits.some((l) => !TEXT_FIELDS.includes(l.field!) || l.field === 'ctaAction')
      )
        return ask('create_binding_unresolved', createBindingQuestion());
      adds[0]!.create = withWords(adds[0]!.create, {
        fields: descLits.flatMap((l) => l.values.map((value) => ({ field: l.field!, value }))),
      });
    }
    // The button of a new section ("a CTA section with a button linking to the product page"): the section has to be able to
    // hold it, and its link is checked like its wording
    const made = membership.filter((m) => m.mode === 'add' && m.path.endsWith('.sections[]'));
    const onButton =
      presence.some((r) => r.mode === 'add' && CTA_SLOT.test(r.path)) ||
      permit.some((p) => CTA_LEAF.test(p));
    if (made.length && intent.createdTypes.length && !onButton) {
      const links = linkTargets(intent, literals, made[0]!.path, doc);
      if (isAsked(links)) return ask(links.reason, links.question);
      // A part that this type of section can't have. What the request lists next to the section is not a part of it
      const listed = intent.additions.flatMap((a) => (a.kind === 'field' ? [a.field] : []));
      const parts = described.filter(
        (f) => !listed.includes(f) && !(isCta(f) && listed.includes('cta')),
      );
      if (links.length && !parts.includes('ctaAction')) parts.push('ctaAction');
      for (const f of parts)
        for (const t of intent.createdTypes)
          if (PART_SECTIONS[f] && !PART_SECTIONS[f].includes(t))
            return ask('part_unsupported', sectionPartQuestion(t, f));
      if (links.length) {
        if (links.length > 1 || made.length > 1 || createCount(made[0]!.create).max !== 1)
          return ask('create_binding_unresolved', createBindingQuestion());
        made[0]!.create = withWords(made[0]!.create, {
          fields: [{ field: 'ctaAction', value: links[0]! }],
        });
      }
    }
  }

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

  // 14. 決定的な値（P1-A-004 の 7 回目）：数値・倍率・向き（速く・明るく・近づける）・ボタンのリンク先・ページの URL。
  //     書けるものは決まった値の検査にする（違う値を成功にしない）。限定した依頼で、値を当てる項目が決まらなければ確かめる
  const decided = valueRules(intent, permit, presence, doc, restricted, literals);
  if (isAsked(decided)) return ask(decided.reason, decided.question);
  values.push(...decided);

  permit = [...new Set(permit)];
  const current: Record<string, string> = {};
  for (const p of permit) {
    const v = valueAt(doc, p);
    if (typeof v === 'string') current[p] = v;
  }
  const single = singleComponent([...permit, ...presence.map((r) => r.path)]);
  if (!target && single) target = single;
  // 新しい文言は、書き換えの葉にも、付け足す葉（今ない見出し・足すボタンの文言）にも当てる（付け足しを違う文言で
  // 成功にしない。P1-A-004 の 7 回目の行列）
  const checks = literalChecks(
    literals,
    [...permit, ...addedLeaves(presence)],
    input.contentLocale,
    doc,
    new Set(addedLeaves(presence)),
  );
  if (isAsked(checks)) return ask(checks.reason, checks.question);
  // 契約は推論・直し・最後の確かめ・提案で同じもの（作った後は変えられない）
  return {
    contract: deepFreeze({
      ...base,
      kind: target && single && !membership.length ? 'fields' : 'paths',
      permit,
      membership,
      presence,
      literals: checks,
      target: single ? target : null,
      current,
      values: uniqueRules(values),
      positions,
    }),
  };
}

/** 付け足しの許可で、新しい文言が入る葉（足すボタンはその文言の葉） */
function addedLeaves(presence: Presence[]): string[] {
  return presence
    .filter((r) => r.mode === 'add')
    .map((r) =>
      /\.(?:primaryCta|secondaryCta|primary|secondary)$/.test(r.path) ? `${r.path}.label` : r.path,
    );
}

/** 付け足す文言の葉の項目（ボタンの文言・見出し・小見出し・本文） */
function leafField(p: string): FieldKind | null {
  if (/\.(?:label|submitLabel)$/.test(p)) return 'ctaLabel';
  const f = fieldsOfPath(p).find((x) => TEXT_FIELDS.includes(x));
  return f ?? null;
}

/** サイト全体の名前の文言（メニューの項目・ページのタイトル） */
function siteWording(doc: SiteDocument): string[] {
  return [...doc.navigation.items.map((n) => n.label), ...doc.pages.map((p) => p.title)];
}

/**
 * 依頼の中の、文書にまだない新しい文言で、どの項目にも結び付いていないもの（今の文言の名指しとして読んだかっこ・
 * 項目の決まらないかっこ）
 */
function unboundWording(
  intent: EditIntent,
  literals: Literal[],
  domain: Set<string>,
  members: FieldKind[],
): string[] {
  // 一覧の項目（特長の項目・メニュー・フォームの入力欄）・ページのタイトルに結び付いたかっこは、足す要素の名前
  const out = [
    ...intent.references,
    ...literals
      .filter((l) => l.quoted && (!l.field || members.includes(l.field)))
      .flatMap((l) => l.values),
  ].filter((v) => !domain.has(quoted(v)));
  return [...new Set(out)];
}

function referenceQuestion(refs: string[]): Record<Loc, string> {
  const ja = refs.map((r) => `「${r}」`).join('、');
  const en = refs.map((r) => `"${r}"`).join(', ');
  return {
    ja: `依頼の${ja}という文言が、選んだ範囲に見つかりませんでした。今の文言をそのまま書くか、変える部品を選んで、もう一度依頼してください（新しく足すものの文言なら、足すものと一緒に「…というボタンを追加」のように書いてください）。`,
    en: `The wording ${en} in the request wasn't found in the selected area. Quote the current wording exactly, or select the section to change, and ask again (for the wording of something new, say what to add, for example: Add a button labeled "…").`,
    ko: `요청의 ${en} 문구를 선택한 범위에서 찾지 못했습니다. 지금 문구를 그대로 적거나 바꿀 섹션을 선택해서 다시 요청해 주세요(새로 추가할 것의 문구라면 "…" 버튼을 추가해 주세요처럼 추가할 것과 함께 적어 주세요).`,
  };
}

function uniqueRules(xs: ValueRule[]): ValueRule[] {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = stableJson(x)!;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The request names an existing section that should receive what it adds */
const hasOwner = (i: EditIntent) => i.ownerTypes.length > 0 || i.plainSection === 'owner';
/**
 * The sections that the names in a request mean (null: they turned out to be no names). With a selection only that area is
 * searched, else the page that the request names, or the whole site
 */
function ownersByName(
  intent: EditIntent,
  input: ContractInput,
): ((Asked | { focus: string[]; types: SectionKind[] }) & { name: string }) | null {
  const { doc } = input;
  const all = focusComponents(null, doc);
  const selected = scopeBases(input.userScope, doc) !== null;
  const pages = intent.pageRefs
    .filter((r) => r.role === 'locator')
    .flatMap((r) => pagesFor(r, doc).map((p) => p.id));
  const pool = (selected ? focusComponents(input.focus, doc) : all).filter(
    (c) => !pages.length || pages.includes(c.page.id),
  );
  const found: Comp[] = [];
  let name: string | null = null;
  const wanted = [...intent.ownerNames, ...intent.targetNames];
  // Only one section at a time is changed by its name
  const names = [...new Set(intent.targetNames.filter((o) => o.sure).map((o) => nameKey(o.name)))];
  if (names.length > 1 || (names.length && intent.sectionTypes.length)) {
    const cands = [
      ...intent.targetNames.flatMap((o) => sectionsNamed(pool, o, doc)),
      ...pool.filter((x) => intent.sectionTypes.includes(x.section.type as never)),
    ];
    const missing = intent.targetNames.find(
      (o) => o.sure && !sectionsNamed(pool, o, doc).length,
    )?.name;
    return missing
      ? {
          reason: 'section_not_found',
          question: ownerMissingQuestion(missing, intent, input, pool),
          name: missing,
        }
      : {
          reason: 'ambiguous_target',
          question: whichQuestion(intent.modify, [...new Set(cands)]),
          name: intent.targetNames[0]!.name,
        };
  }
  for (const o of wanted) {
    const hits = sectionsNamed(pool, o, doc);
    if (intent.targetNames.includes(o) && hits.length > 1)
      return {
        reason: 'ambiguous_target',
        question: whichQuestion(intent.modify, hits),
        name: o.name,
      };
    // Words that can mean something else name a section when one outside the area has exactly this heading
    const outside = hits.length || o.sure || !o.name ? null : sectionsNamed(all, o, doc)[0];
    const missing = outside ? headingOf(outside) : o.sure && !hits.length ? o.name : null;
    if (missing !== null)
      return {
        reason: 'section_not_found',
        question: ownerMissingQuestion(missing, intent, input, pool),
        name: missing,
      };
    if (hits.length) name ??= o.sure ? o.name : headingOf(hits[0]!);
    found.push(...hits);
  }
  if (name === null) return null;
  // The owners that are named by their type, in the same list
  found.push(...pool.filter((c) => intent.sectionTypes.includes(c.section.type as SectionKind)));
  return {
    focus: [...new Set(found.map((c) => `section:${c.section.id}`))],
    types: [...new Set(found.map((c) => c.section.type as SectionKind))],
    name,
  };
}

const headingOf = (c: Comp): string => {
  const h = (c.section.props as { heading?: unknown }).heading;
  return typeof h === 'string' ? oneLine(h) : '';
};

/**
 * The sections with this name: by their heading, else by their button when it stands in front of one, else by any wording in them, else
 * by another usual name of their type
 */
function sectionsNamed(pool: Comp[], o: OwnerName, doc: SiteDocument): Comp[] {
  const name = nameKey(o.name);
  const said = nameKey(o.said);
  const heads = pool.map((c) => ({ c, head: nameKey(headingOf(c)) }));
  const whole = heads.filter((x) =>
    o.first ? !!x.head && ` ${name} `.startsWith(` ${x.head} `) : hasName(said, x.head, true),
  );
  if (whole.length) {
    const longest = Math.max(...whole.map((x) => x.head.length));
    return whole.filter((x) => x.head.length === longest).map((x) => x.c);
  }
  if (!o.sure) return [];
  const partly = heads.filter((x) => hasName(x.head, name)).map((x) => x.c);
  if (partly.length) return partly;
  if (o.button) {
    const pages = pagesFor({ text: o.name, kind: pageKind(o.name) }, doc).map((p) => p.id);
    const hits = pool.filter(({ section: { props } }) =>
      CTA_KEYS.some((k) => {
        const b = (props as Record<string, { label?: string; action?: { pageId?: string } }>)[k];
        return (
          !!b && (hasName(nameKey(b.label ?? ''), name) || pages.includes(b.action?.pageId ?? ''))
        );
      }),
    );
    if (hits.length) return hits;
  }
  const wording = o.bare
    ? []
    : pool.filter((c) => textsOf(c.section.props).some((t) => nameKey(t) === name));
  if (wording.length) return wording;
  const type = ownerType(o.name);
  return type ? pool.filter((c) => c.section.type === type) : [];
}

/** No section has the name: ask, with the heading of a section that can receive the part as the example */
function ownerMissingQuestion(
  name: string,
  intent: EditIntent,
  input: ContractInput,
  pool: Comp[],
): Record<Loc, string> {
  const scope = input.userScope ?? [];
  const area = (l: Loc) => areaLabel(scope, input.doc, l);
  const part = {
    ...intent,
    ownerNames: [],
    targetNames: [],
    sectionTypes: [],
    ownerTypes: [],
    plainSection: null,
  };
  const can = pool.find(
    (c) =>
      headingOf(c) &&
      !('question' in resolveContract(part, { ...input, focus: [`section:${c.section.id}`] })),
  );
  const eg = can && headingOf(can);
  if (scope.some((r) => r.startsWith('section:')))
    return {
      ja: `依頼の「${name}」に当たる部品が、画面で選んだ範囲（${area('ja')}）にありません。選んだ部品のことなら「${name}」を書かずに、別の部品のことならその部品を選び直して、もう一度依頼してください。`,
      en: `The area selected on screen (${area('en')}) has no section called "${name}". If you mean the selected section, leave "${name}" out; if you mean another one, select that section, and ask again.`,
      ko: `화면에서 선택한 범위(${area('ko')})에 "${name}"에 해당하는 섹션이 없습니다. 선택한 섹션을 말하는 것이면 "${name}"을(를) 빼고, 다른 섹션이면 그 섹션을 다시 선택해서 요청해 주세요.`,
    };
  const link = intent.fieldOps.cta?.includes('add');
  return {
    ja: `依頼の「${name}」に当たる部品が、選んだ範囲（${area('ja')}）に見つかりませんでした。対象の部品を画面で選ぶか、部品の今の見出し${eg ? `（例：「${eg}」）` : ''}で書いて、もう一度依頼してください。`,
    en: `No section in the area of the request (${area('en')}) is called "${name}". Select the section you mean, or name it by its current heading${eg ? ` (for example, "${eg}")` : ''}, and ask again.${link ? ` If "${name}" is where the button should lead, write "a button linking to" and a page, a section or a URL.` : ''}`,
    ko: `요청 범위(${area('ko')})에서 요청의 "${name}"에 해당하는 섹션을 찾지 못했습니다. 대상 섹션을 화면에서 선택하거나 섹션의 지금 제목${eg ? `(예: "${eg}")` : ''}으로 적어서 다시 요청해 주세요.`,
  };
}

/** Something is to be added to an item: say how to extend an item, and how to add one */
const intoItemQuestion = (): Record<Loc, string> => ({
  ja: '今ある項目に説明・画像・ボタンなどを足す依頼は、そのままでは実行できません。今の項目の文章を増やすなら「項目を詳しく書き直して」、新しい項目を足すなら「項目を1つ追加して」のように書いて、もう一度依頼してください。',
  en: 'This asks to add something to items that are already there, which can\'t be done as an addition. To extend their text, write "Rewrite the items with more detail"; for a new item, write "Add one item", and ask again.',
  ko: '지금 있는 항목에 설명, 이미지, 버튼 등을 추가하는 요청은 그대로는 실행할 수 없습니다. 항목의 글을 늘리려면 "항목을 더 자세하게 바꿔 주세요", 새 항목을 추가하려면 "항목을 하나 추가해 주세요"라고 적어서 다시 요청해 주세요.',
});

/** The request adds a section (named by type or not) */
const addsSection = (i: EditIntent) =>
  i.structure.includes('add') && (i.createdTypes.length > 0 || i.plainSection === 'created');

/** A section in a sentence of the clarifying questions ("特長の部品", "the features section", "특징 섹션") */
const sectionPhrase = (t: SectionKind | null, l: Loc): string => {
  if (!t) return { ja: 'この部品', en: 'this section', ko: '이 섹션' }[l];
  const w = sectionWord(t, l);
  return l === 'ja'
    ? /部品$/.test(w)
      ? w
      : `${w}の部品`
    : l === 'en'
      ? `the ${/section$/.test(w) ? w : `${w} section`}`
      : /섹션$/.test(w)
        ? w
        : `${w} 섹션`;
};

/** A request that adds one part to an existing section, as an example in the clarifying questions */
function addPartExample(t: SectionKind | null, owner: SectionKind | null, word: string | null) {
  const to = {
    ja:
      owner && !/部品$/.test(sectionWord(owner, 'ja'))
        ? sectionWord(owner, 'ja')
        : sectionPhrase(owner, 'ja'),
    en: sectionPhrase(owner, 'en'),
    ko: sectionPhrase(owner, 'ko'),
  };
  const said = (ja: string, en: string, ko: string, article = 'an'): Record<Loc, string> => ({
    ja: word ? `${to.ja}に「${word}」という${ja}を追加して` : `${to.ja}に${ja}を追加して`,
    en: word ? `Add ${article} ${en} "${word}" to ${to.en}` : `Add ${article} ${en} to ${to.en}`,
    ko: word ? `${to.ko}에 "${word}" ${ko}을 추가해 주세요` : `${to.ko}에 ${ko}을 추가해 주세요`,
  });
  switch (t) {
    case 'hero':
    case 'cta':
      return said('ボタン', 'button', '버튼', 'a');
    case 'contact_form':
      return said('入力欄', 'input field', '입력란');
    case 'gallery':
      return {
        ja: `${to.ja}に画像を追加して`,
        en: `Add an image to ${to.en}`,
        ko: `${to.ko}에 이미지를 추가해 주세요`,
      };
    case 'text':
      return said('見出し', 'heading', '제목', 'a');
    default:
      return said('項目', 'item', '항목');
  }
}

/**
 * The request adds something to an existing section but doesn't say what ("特長に「保証あり」を追加して"): ask for the part, and
 * show how to write both readings (a part of that section, or a new section)
 */
function partUnresolvedQuestion(intent: EditIntent, named: { list: Comp[] }): Asked {
  const owner = intent.ownerTypes.length === 1 ? intent.ownerTypes[0]! : null;
  const target = named.list.length === 1 ? (named.list[0]!.section.type as SectionKind) : null;
  const word = intent.literals.find((l) => l.quoted)?.values[0] ?? null;
  const part = addPartExample(owner ?? target, owner, word);
  const fresh = owner && {
    ja: word
      ? `見出しが「${word}」の${sectionPhrase(owner, 'ja')}を追加して`
      : `${sectionPhrase(owner, 'ja')}を追加して`,
    en: `Add a new ${sectionPhrase(owner, 'en').slice(4)}${word ? ` with the heading "${word}"` : ''}`,
    ko: word
      ? `"${word}"이라는 ${sectionPhrase(owner, 'ko')}을 추가해 주세요`
      : `${sectionPhrase(owner, 'ko')}을 추가해 주세요`,
  };
  const where = (l: Loc) => sectionPhrase(owner, l);
  return {
    reason: 'part_unresolved',
    question: {
      ja: `${word ? `「${word}」を${where('ja')}の何として追加するか` : `${where('ja')}に何を追加するか`}、決められませんでした。足すもの（項目・見出し・ボタンなど）を書いて、もう一度依頼してください（例：${part.ja}）。${fresh ? `新しい部品として足すなら、「${fresh.ja}」と書いてください。` : ''}`,
      en: `It isn't clear what ${word ? `"${word}" should be in ${where('en')}` : `should be added to ${where('en')}`}. Say what to add (an item, a heading, a button, …) and ask again, for example: ${part.en}.${fresh ? ` To add a new section instead: ${fresh.en}.` : ''}`,
      ko: `${word ? `"${word}"을(를) ${where('ko')}에 무엇으로 추가할지` : `${where('ko')}에 무엇을 추가할지`} 정할 수 없습니다. 추가할 것(항목, 제목, 버튼 등)을 적어서 다시 요청해 주세요(예: ${part.ko}).${fresh ? ` 새 섹션으로 추가하려면 "${fresh.ko}"라고 적어 주세요.` : ''}`,
    },
  };
}

/**
 * The request adds a section to an existing section: ask for the place of the new section, or for the part to add. `name`: the
 * owner has no type ("Add a FAQ section to the footer")
 */
function sectionInSectionQuestion(intent: EditIntent, name?: string): Asked {
  const owner = intent.ownerTypes[0] ?? null;
  const made = intent.createdTypes[0] ?? null;
  const part = addPartExample(owner, owner, null);
  const add: Record<Loc, string> = {
    ja: made ? `${sectionPhrase(made, 'ja')}を追加して` : '部品を1つ追加して',
    en: made ? `Add a new ${sectionPhrase(made, 'en').slice(4)}` : 'Add one section',
    ko: made ? `${sectionPhrase(made, 'ko')}을 추가해 주세요` : '섹션을 하나 추가해 주세요',
  };
  if (name && !owner)
    return {
      reason: 'section_in_section',
      question: {
        ja: `「${name}」の中に、部品は追加できません。ページに新しい部品として足すなら「${name}」を書かずに、置く場所（「一番下に」「特長の下に」など）だけを書いて、もう一度依頼してください（例：${add.ja.replace(/を(?:1つ)?追加して$/, 'を一番下に追加して')}）。`,
        en: `A section can't be added inside "${name}". To add it to the page, leave "${name}" out and say only where it goes ("at the bottom", "below the features section"), and ask again. For example: ${add.en} at the bottom.`,
        ko: `"${name}" 안에는 섹션을 추가할 수 없습니다. 페이지에 새 섹션으로 추가하려면 "${name}"을(를) 빼고 놓을 위치("맨 아래에", "특징 섹션 아래에" 등)만 적어서 다시 요청해 주세요(예: ${add.ko.replace(/(을 추가해 주세요|를 하나 추가해 주세요|을 하나 추가해 주세요)$/, '을 맨 아래에 추가해 주세요')}).`,
      },
    };
  const below: Record<Loc, string> = owner
    ? {
        ja: `${sectionWord(owner, 'ja')}の下に${add.ja}`,
        en: `${add.en} below ${sectionPhrase(owner, 'en')}`,
        ko: `${sectionPhrase(owner, 'ko')} 아래에 ${add.ko}`,
      }
    : add;
  return {
    reason: 'section_in_section',
    question: {
      ja: `部品の中に、別の部品は追加できません。新しい部品として足すなら置く場所を、${sectionPhrase(owner, 'ja')}の中に足すなら足すもの（項目・見出し・ボタンなど）を書いて、もう一度依頼してください（例：${below.ja}／${part.ja}）。`,
      en: `A section can't be added inside another section. Say where the new section goes, or name the part to add to ${sectionPhrase(owner, 'en')} (an item, a heading, a button, …), and ask again. For example: ${below.en}. Or: ${part.en}.`,
      ko: `섹션 안에 다른 섹션은 추가할 수 없습니다. 새 섹션으로 추가하려면 놓을 위치를, ${sectionPhrase(owner, 'ko')} 안에 추가하려면 추가할 것(항목, 제목, 버튼 등)을 적어서 다시 요청해 주세요(예: ${below.ko} / ${part.ko}).`,
    },
  };
}

/**
 * 足す部品の説明の項目：部品の追加の節で、足す部品の種類を名指しし、項目の操作が追加だけなら、その項目は足す部品の中身
 * （今ある部品の項目の変更ではない）。足す部品か、項目の足し先かは依頼の文で決める（同じ種類の部品が今あるか・画面で何を
 * 選んだかでは変わらない。P1-C-001）
 */
function dropDescriptors(intent: EditIntent): EditIntent {
  if (!intent.structure.includes('add') || !intent.createdTypes.length || hasOwner(intent))
    return intent;
  const desc = intent.modify.filter((f) => {
    // "a button" is recorded as the button itself, not as its label or link
    const ks = [...(intent.fieldOps[f] ?? []), ...(isCta(f) ? (intent.fieldOps.cta ?? []) : [])];
    return ks.length > 0 && ks.every((k) => k === 'add');
  });
  if (!desc.length) return intent;
  return {
    ...intent,
    modify: intent.modify.filter((f) => !desc.includes(f)),
    exclusive: intent.exclusive.filter((f) => !desc.includes(f)),
  };
}

/** "below this section": the section selected on screen, when exactly one is selected (else the reference isn't found) */
function selectedReference(intent: EditIntent, scope: string[] | null | undefined): EditIntent {
  if (!intent.positions.some((p) => p.ref.selected)) return intent;
  const ids = (scope ?? []).filter((r) => r.startsWith('section:')).map((r) => r.slice(8));
  if (ids.length !== 1) return intent;
  return {
    ...intent,
    positions: intent.positions.map((p) =>
      p.ref.selected ? { ...p, ref: { ...p.ref, id: ids[0]! } } : p,
    ),
  };
}

/** The order of the parts inside a section, from top to bottom. It is set by the design and can't be asked for */
const PART_ORDER: (FieldKind | 'cta')[] = ['heading', 'subheading', 'body', 'cta'];
const partOrder = (f: FieldKind | 'cta' | 'url' | undefined) =>
  PART_ORDER.indexOf(f === 'ctaLabel' || f === 'ctaAction' ? 'cta' : (f as FieldKind));

/** The fields that an "add" clause adds */
const addedFields = (intent: EditIntent) =>
  (Object.entries(intent.fieldOps) as [FieldKind | 'cta', string[]][])
    .filter(([, ops]) => ops.includes('add'))
    .map(([f]) => f);

/**
 * The place of what is added is kept (P1-C-006): a section has a position rule, a list appends at the end, and a part with a
 * fixed place ("a button below the heading") is there by design. Anything else would drop a part of the request
 */
function placeKept(
  intent: EditIntent,
  got: { membership: Membership[]; presence: Presence[]; positions: PositionRule[] },
): boolean {
  const lists = got.membership.filter((m) => m.mode === 'add');
  if (intent.newPlace) {
    const kept = (c?: CreateSpec) =>
      intent.newPlace === 'last' ? c?.appendOnly : c?.at === Number(intent.newPlace) - 1;
    if (!lists.length || !lists.every((m) => kept(m.create))) return false;
  }
  if (!intent.destination && !intent.ordinal && !intent.positions.length) return true;
  if (lists.length) {
    if (got.positions.some((r) => r.ids === null)) return true;
    return (
      intent.destination === 'last' &&
      !intent.positions.length &&
      lists.every((m) => m.create?.appendOnly)
    );
  }
  if (intent.destination || intent.ordinal || !got.presence.some((r) => r.mode === 'add'))
    return false;
  const parts = addedFields(intent).map(partOrder);
  return intent.positions.every((p) => {
    const ref = partOrder(p.ref.field);
    if (ref < 0 || !parts.length || parts.some((x) => x < 0)) return false;
    return parts.every((x) =>
      p.relation === 'after' ? ref <= x : p.relation === 'before' ? ref > x : ref === x,
    );
  });
}

/** What the request adds, for the question about its place */
function placedPart(intent: EditIntent): FamilyKey {
  const f = addedFields(intent)[0];
  return f ?? 'section';
}

/** The place can't be read as one place: name the ways that work */
function placeQuestion(intent: EditIntent, adds: boolean): Record<Loc, string> {
  const at = intent.unclearPlace ?? '';
  if (!adds)
    return {
      ja: `動かす先の場所（${at}）が、1つに決まりませんでした。「一番上に」「一番下に」「2番目に」か、「特長の下に」のように基準の部品を1つ書いて、もう一度依頼してください。`,
      en: `It isn't clear where to move it ("${at}"). Say "to the top", "to the bottom" or "to second place", or name one section ("below the features section"), and ask again.`,
      ko: `옮길 위치(${at})를 하나로 정할 수 없습니다. "맨 위로", "맨 아래로", "두 번째로" 또는 "특징 섹션 아래로"처럼 기준이 되는 섹션을 하나 적어서 다시 요청해 주세요.`,
    };
  return {
    ja: `足すものを置く場所（${at}）が、1 つに決まりませんでした。部品なら「一番上に」「一番下に」か、「特長の下に」のように基準の部品を 1 つ書いて、もう一度依頼してください（例：よくある質問の部品を一番下に追加して）。`,
    en: `It isn't clear where the new element goes ("${at}"). For a section, say "at the top", "at the bottom", or name one section ("below the features section"), and ask again. For example: Add a FAQ section at the bottom.`,
    ko: `추가할 것을 놓을 위치(${at})를 하나로 정할 수 없습니다. 섹션이라면 "맨 위에", "맨 아래에" 또는 "특징 섹션 아래에"처럼 기준이 되는 섹션을 하나 적어서 다시 요청해 주세요(예: 자주 묻는 질문 섹션을 맨 아래에 추가해 주세요).`,
  };
}

/** The page has too few sections for a place counted from the top */
function ordinalQuestion(n: number): Record<Loc, string> {
  return {
    ja: `このページは部品が少ないため、${n}番目には置けません。「一番下に」か、「特長の下に」のように基準の部品を 1 つ書いて、もう一度依頼してください。`,
    en: `The page has too few sections for position ${n}. Say "at the bottom", or name one section ("below the features section"), and ask again.`,
    ko: `이 페이지에는 섹션이 적어서 ${n}번째에 놓을 수 없습니다. "맨 아래에" 또는 "특징 섹션 아래에"처럼 기준이 되는 섹션을 하나 적어서 다시 요청해 주세요.`,
  };
}

/** A section that isn't shown stands before that place: with and without it the number means two places */
function hiddenOrdinalQuestion(n: number): Record<Loc, string> {
  return {
    ja: `隠している部品があるため、${n}番目の場所が1つに決まりません。「特長の下に」のように基準の部品を1つ書いて、もう一度依頼してください。`,
    en: `Some sections are hidden, so it isn't clear where position ${n} is. Name one section ("below the features section") and ask again.`,
    ko: `숨긴 섹션이 있어서 ${n}번째 위치를 하나로 정할 수 없습니다. "특징 섹션 아래에"처럼 기준이 되는 섹션을 하나 적어서 다시 요청해 주세요.`,
  };
}

/** The section can't get to that place from here. Dragging it in the studio writes the order of all sections, so there it works */
function noRoomQuestion(rule: PositionRule): Record<Loc, string> {
  if (rule.device) {
    const view = {
      mobile: { ja: 'スマホ', en: 'Phone', ko: '모바일' },
      desktop: { ja: 'PC', en: 'Desktop', ko: 'PC' },
    }[rule.device];
    return {
      ja: `ここからは、その場所に動かせません。プレビューを「${view.ja}」に切り替えて、部品をドラッグしてください。一番上か一番下への移動なら、ここで依頼できます。`,
      en: `The section can't be moved to that place from here. Switch the preview to ${view.en} and drag the section there. Moving it to the top or the bottom works here.`,
      ko: `여기에서는 그 위치로 옮길 수 없습니다. 미리보기를 "${view.ko}"로 바꾸고 섹션을 드래그해 주세요. 맨 위나 맨 아래로 옮기는 것은 여기에서 요청할 수 있습니다.`,
    };
  }
  return rule.ids
    ? {
        ja: 'このページは、PCとスマホで部品の並びが違うため、両方を一度にその場所へ動かせません。プレビューを「PC」と「スマホ」に切り替えて、それぞれで部品をドラッグしてください。',
        en: "The sections of this page stand in a different order on phones, so the section can't be moved to that place on both at once. Switch the preview to Desktop and to Phone, and drag the section in each.",
        ko: '이 페이지는 PC와 모바일의 섹션 순서가 달라서 한 번에 두 곳 모두 그 위치로 옮길 수 없습니다. 미리보기를 "PC"와 "모바일"로 바꾸고 각각 섹션을 드래그해 주세요.',
      }
    : {
        ja: 'このページは、PCとスマホで部品の並びが違うため、両方の同じ場所には追加できません。場所を書かずに追加してから、プレビューを「PC」と「スマホ」に切り替えて、それぞれで部品をドラッグしてください。',
        en: "The sections of this page stand in a different order on phones, so a new section can't get that place on both. Add it without a place, then switch the preview to Desktop and to Phone, and drag the section in each.",
        ko: '이 페이지는 PC와 모바일의 섹션 순서가 달라서 두 곳 모두 그 위치에 추가할 수 없습니다. 위치를 적지 않고 추가한 뒤, 미리보기를 "PC"와 "모바일"로 바꾸고 각각 섹션을 드래그해 주세요.',
      };
}

/** The place can't be kept for this kind of element (a button, an item at the top of its list, a page) */
function placeUnsupportedQuestion(
  f: FamilyKey,
  intent: EditIntent,
  input: ContractInput,
): Record<Loc, string> {
  const q = (loc: Loc) => familyLabel(f, loc);
  if (f === 'page')
    return {
      ja: '新しいページは、メニューの末尾に追加されます。ほかの場所を指定して追加することはできません。場所の指定を外して、もう一度依頼してください（メニューの順番は、追加した後に変えられます）。',
      en: "A new page is added at the end of the menu, so another place can't be set. Remove the place and ask again (the order of the menu can be changed afterwards).",
      ko: '새 페이지는 메뉴의 맨 끝에 추가되므로 다른 위치를 지정할 수 없습니다. 위치 지정을 빼고 다시 요청해 주세요(메뉴 순서는 추가한 뒤에 바꿀 수 있습니다).',
    };
  // The entries of a section and the fields of a form can go to any place that the list has, when a clause of its own says it
  if (f === 'items' || f === 'form') {
    if (typeof intent.newPlace === 'number')
      return {
        ja: '一覧にその番号の場所はありません。「一番上に置いて」のように書くか、場所を書かずに（最後に追加されます）、もう一度依頼してください。',
        en: 'The list has no such place. Say "put it at the top", or leave out the place (it goes to the end), and ask again.',
        ko: '목록에 그 번호의 자리가 없습니다. "맨 위에 놓아 주세요"처럼 적거나 위치를 적지 말고(맨 끝에 추가됩니다) 다시 요청해 주세요.',
      };
    // The example has to work here: without a selected section it names one, if need be another one that has a list
    const selected = input.userScope?.some((ref) => ref.startsWith('section:'));
    const lists = focusComponents(input.userScope ?? input.focus, input.doc).flatMap((c) =>
      'items' in c.section.props && c.section.type !== 'extension_block' ? [c.section.type] : [],
    );
    const section = intent.sectionTypes[0] ?? (selected ? null : lists[0]) ?? null;
    const to = (l: Loc) =>
      f === 'form'
        ? { ja: 'フォームに', en: ' to the form', ko: '양식에 ' }[l]
        : section
          ? `${l === 'en' ? ' to ' : ''}${sectionPhrase(section, l)}${{ ja: 'に', en: '', ko: '에 ' }[l]}`
          : '';
    const thing = {
      items: { ja: '項目', en: 'an item', ko: '항목' },
      form: { ja: '入力欄', en: 'a field', ko: '입력란' },
    }[f];
    return {
      ja: `${thing.ja}を一覧の最後以外に追加するときは、追加と場所を分けて書いてください（例：${to('ja')}${thing.ja}を追加して、一番上に置いて）。場所を書かなければ、最後に追加されます。`,
      en: `To add ${thing.en} anywhere but at the end of the list, say the place separately and ask again (without a place it goes to the end). For example: Add ${thing.en}${to('en')} and put it at the top.`,
      ko: `목록의 맨 끝이 아닌 곳에 ${thing.ko}을(를) 추가하려면 추가와 위치를 나누어 적어 주세요(예: ${to('ko')}${thing.ko}을(를) 추가해 주세요. 맨 위에 놓아 주세요). 위치를 적지 않으면 맨 끝에 추가됩니다.`,
    };
  }
  const list = intent.modify.some((x) => MEMBER_WORDS.includes(x));
  return list
    ? {
        ja: `${q('ja')}は、一覧の最後にだけ追加できます。「最後に追加して」と書くか場所の指定を外して、もう一度依頼してください（ほかの場所には、追加した後に移動できます）。`,
        en: `New ${q('en')} can only be added at the end of the list. Say "at the end" or remove the place, and ask again (it can be moved afterwards).`,
        ko: `${q('ko')}은(는) 목록의 맨 끝에만 추가할 수 있습니다. "맨 끝에 추가해 주세요"라고 적거나 위치 지정을 빼고 다시 요청해 주세요(추가한 뒤에 옮길 수 있습니다).`,
      }
    : {
        ja: `${q('ja')}の場所は部品の中で決まっているため、置く場所を指定して追加することはできません。場所の指定を外して、足す部品（例：メインビジュアル）を書くか、部品ごと追加する依頼として、もう一度依頼してください。`,
        en: `The place of the ${q('en')} inside a section is set by the design, so it can't be added at a chosen place. Remove the place and name the section to add it to (for example, the hero), or ask to add a whole section there.`,
        ko: `${q('ko')}의 위치는 섹션 안에서 정해져 있어 위치를 지정해 추가할 수 없습니다. 위치 지정을 빼고 추가할 섹션(예: 메인 비주얼)을 적거나, 그 위치에 섹션째 추가하는 요청으로 다시 요청해 주세요.`,
      };
}

const TREND_LEAF: Record<Trend, [RegExp, 'gt' | 'lt']> = {
  faster: [/\.motion\.rotateSpeed$/, 'gt'],
  slower: [/\.motion\.rotateSpeed$/, 'lt'],
  brighter: [/\.lighting\.intensity$/, 'gt'],
  darker: [/\.lighting\.intensity$/, 'lt'],
  closer: [/\.(?:camera|mobile)\.distance$/, 'lt'],
  farther: [/\.(?:camera|mobile)\.distance$/, 'gt'],
};

/** 依頼の決定的な値の決まり（数値・倍率・向き・リンク先・ページの URL） */
/** 値の中の数値の葉（数値ならその値。オブジェクトなら中の数値の葉。配列の中は数えない） */
function numericLeaves(v: unknown, path: string): string[] {
  if (typeof v === 'number') return [path];
  if (!v || typeof v !== 'object' || Array.isArray(v)) return [];
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) =>
    numericLeaves(x, `${path}.${k}`),
  );
}

function valueRules(
  intent: EditIntent,
  permit: string[],
  presence: Presence[],
  doc: SiteDocument,
  restricted: boolean,
  literals: Literal[],
): ValueRule[] | Asked {
  const out: ValueRule[] = [];
  const numeric = [...new Set(permit)].filter((p) => typeof valueAt(doc, p) === 'number');
  const unresolvedValue = (what: Record<Loc, string>): Asked => ({
    reason: 'value_unresolved',
    question: {
      ja: `依頼の${what.ja}を、どの項目に当てるか決められませんでした。変える項目（例：3D の回転の速さ）を 1 つ書いて、もう一度依頼してください。`,
      en: `It isn't clear which setting the ${what.en} applies to. Name one setting (for example, the 3D rotation speed) and ask again.`,
      ko: `요청의 ${what.ko}을(를) 어느 항목에 적용할지 정하지 못했습니다. 바꿀 항목(예: 3D 회전 속도)을 하나 적어서 다시 요청해 주세요.`,
    },
  });
  if (intent.numbers.length) {
    const nums = [...new Set(intent.numbers)];
    if (numeric.length === 1 && nums.length === 1)
      out.push({
        path: numeric[0]!,
        expect: { kind: 'equals', value: JSON.stringify(nums[0]) },
        required: true,
      });
    // 数値をどの項目に当てるか決まらない：限定した依頼か、広くない依頼で数値の項目が 2 つ以上なら確かめる（数値を
    // 決まりにしないまま、数値の項目を自由に変える許可にしない。8 回目）
    else if ((restricted || (!intent.broad && numeric.length > 1)) && numeric.length)
      return unresolvedValue({ ja: '数値', en: 'number', ko: '숫자' });
  }
  if (intent.factor !== null) {
    if (numeric.length === 1) {
      const now = valueAt(doc, numeric[0]!) as number;
      out.push({
        path: numeric[0]!,
        expect: {
          kind: 'equals',
          value: JSON.stringify(Math.round(now * intent.factor * 1e6) / 1e6),
        },
        required: true,
      });
    } else if (restricted || (!intent.broad && numeric.length > 1))
      return unresolvedValue({ ja: '倍率', en: 'multiplier', ko: '배율' });
  }
  if (!intent.numbers.length && intent.factor === null)
    for (const t of intent.trends) {
      const [re, kind] = TREND_LEAF[t];
      // 組：増減ごと・ページごと（1 つの増減の候補の葉の中だけ、どれか 1 つでよい。別々に頼まれた増減・ページは
      // それぞれ満たす。P1-A-004 の 9 回目）
      for (const p of numeric.filter((x) => re.test(x)))
        out.push({
          path: p,
          expect: { kind, value: valueAt(doc, p) as number },
          required: true,
          group: `${t}@${/^pages\[([^\]]+)\]/.exec(p)?.[1] ?? ''}`,
        });
    }
  // ボタンのリンク先：URL・メール・電話・ページ（名前か行き先の名指し）。1 つのリンク先に決まるときだけ
  // 足すボタン（場所の候補が主・副の 2 つでも）にも、頼まれたリンク先を求める（F26：「製品ページへのリンクのボタンを追加」で、
  // 違うページへのボタンを足した出力を通さない）
  const added = [
    ...new Set(
      presence
        .filter(
          (r) =>
            r.mode === 'add' && /\.(?:primaryCta|secondaryCta|primary|secondary)$/.test(r.path),
        )
        .map((r) => `${r.path}.action`),
    ),
  ];
  const changedActions = permit.filter((p) =>
    /\.(?:primaryCta|secondaryCta|primary|secondary)\.action$/.test(p),
  );
  const actions = changedActions.length ? changedActions : added;
  if (actions.length === 1 || (actions.length > 1 && !changedActions.length)) {
    const uniq = linkTargets(intent, literals, actions[0]!, doc);
    if (isAsked(uniq)) return uniq;
    if (uniq.length > 1)
      return {
        reason: 'value_conflict',
        question: {
          ja: '依頼の中で、ボタンのリンク先が 2 つ以上書かれています。リンク先を 1 つに決めて、もう一度依頼してください。',
          en: 'The request gives more than one destination for the button. Choose one and ask again.',
          ko: '요청에 버튼 링크가 두 개 이상 적혀 있습니다. 하나로 정해서 다시 요청해 주세요.',
        },
      };
    if (uniq.length === 1)
      out.push({
        path: actions[0]!,
        expect: { kind: 'equals', value: uniq[0]! },
        required: true,
        ...(actions.length > 1 ? { others: actions.slice(1) } : {}),
      });
  }
  // ページの URL（スラッグ）：かっこの中の値
  const slugs = permit.filter((p) => /^pages\[[^\]]+\]\.slug$/.test(p));
  const slugVals = literals.filter((l) => l.field === 'slug' && l.quoted).flatMap((l) => l.values);
  if (slugs.length === 1 && slugVals.length === 1)
    out.push({
      path: slugs[0]!,
      expect: { kind: 'equals', value: JSON.stringify(slugVals[0]!.replace(/^\/+|\/+$/g, '')) },
      required: true,
    });
  // ページのタイトルの新しい文言：一緒に変えてよいメニューの名前も、変えるならその文言（別の名前にしない。7 回目の行列）
  const titleVals = literals
    .filter((l) => l.field === 'pageTitle' && l.quoted)
    .flatMap((l) => l.values);
  if (titleVals.length === 1 && permit.some((p) => /^pages\[[^\]]+\]\.title$/.test(p)))
    for (const p of permit.filter((x) => /^navigation\.items\[[^\]]+\]\.label$/.test(x)))
      // equals は変えない値も通す（変えるならこの文言）
      out.push({ path: p, expect: { kind: 'equals', value: JSON.stringify(titleVals[0]!) } });
  return out;
}

/** 依頼の値から、ボタンのリンク先を作る（URL・メール・電話・ページの名前） */
function actionOf(v: string, doc: SiteDocument): Record<string, string> | null {
  const t = v.trim();
  if (/^https?:\/\//i.test(t)) return { type: 'url', href: t };
  if (/^mailto:/i.test(t)) return { type: 'email', address: t.slice(7) };
  if (/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(t)) return { type: 'email', address: t };
  if (/^tel:/i.test(t)) return { type: 'tel', number: t.slice(4) };
  if (/^\+?[\d\s()-]{6,}$/.test(t)) return { type: 'tel', number: t };
  const page = doc.pages.filter((p) => norm(p.title) === norm(t) || norm(p.slug) === norm(t));
  return page.length === 1 ? { type: 'page', pageId: page[0]!.id } : null;
}

/**
 * The links that the request gives for a button at `path` (as canonical JSON). Every one has to be found, or is asked about
 * (feedback 3: an unknown page was dropped, so any link was accepted)
 */
function linkTargets(
  intent: EditIntent,
  literals: Literal[],
  path: string,
  doc: SiteDocument,
): string[] | Asked {
  const wanted: unknown[] = [];
  const page = doc.pages.find((p) => path.startsWith(`pages[${p.id}].`));
  const values = literals.filter((l) => l.field === 'ctaAction').flatMap((l) => l.values);
  for (const v of [...values, ...intent.linkNames]) {
    const a = actionOf(v, doc) ?? namedTarget(v, page, doc);
    if (isAsked(a)) return a;
    wanted.push(a);
  }
  for (const r of intent.pageRefs.filter((x) => x.role === 'destination')) {
    const pages = pagesFor(r, doc);
    if (pages.length !== 1) return linkPageQuestion(r.text, pages);
    wanted.push({ type: 'page', pageId: pages[0]!.id });
  }
  for (const t of intent.linkTypes) {
    const found = (page?.sections ?? []).filter((s) => s.type === t);
    if (found.length !== 1) return linkSectionQuestion(t, found);
    wanted.push({ type: 'section', sectionId: found[0]!.id });
  }
  return [...new Set(wanted.map((w) => stableJson(w)!))];
}

/** The request adds a section with a part that this type of section doesn't have */
function sectionPartQuestion(type: SectionKind, field: FieldKind): Record<Loc, string> {
  const part = (l: Loc) =>
    isCta(field)
      ? { ja: 'ボタンやリンク', en: 'button or a link', ko: '버튼이나 링크' }[l]
      : labels([field], l);
  const can = PART_SECTIONS[field]!;
  const list = (l: Loc) =>
    can.map((t) => sectionWord(t, l)).join({ ja: 'か', en: ' or ', ko: ' 또는 ' }[l]);
  const plain = {
    ja: `${sectionPhrase(type, 'ja')}を追加して`,
    en: `Add a ${sectionPhrase(type, 'en').slice(4)}`,
    ko: `${sectionPhrase(type, 'ko')}을 추가해 주세요`,
  };
  return {
    ja: `${sectionPhrase(type, 'ja')}には、${part('ja')}を付けられません。付けられる部品（${list('ja')}）を追加するか、${part('ja')}を外して、もう一度依頼してください（例：${plain.ja}）。`,
    en: `The ${sectionPhrase(type, 'en').slice(4)} can't have ${aOrAn(part('en'))}. Add a section that can (${list('en')}), or leave that part out, and ask again. For example: ${plain.en}.`,
    ko: `${sectionPhrase(type, 'ko')}에는 ${part('ko')}을(를) 넣을 수 없습니다. 넣을 수 있는 섹션(${list('ko')})을 추가하거나 그 부분을 빼고 다시 요청해 주세요(예: ${plain.ko}).`,
  };
}

/** A part named right after a new section can belong to it, or to an existing section: show how to say each */
function ownerQuestion(o: NonNullable<EditIntent['unclearOwner']>): Record<Loc, string> {
  const button = o.field === 'cta';
  const part = (l: Loc) =>
    button ? { ja: 'ボタン', en: 'button', ko: '버튼' }[l] : labels([o.field as FieldKind], l);
  const made = {
    ja: button
      ? `「…」というボタンのある${sectionPhrase(o.type, 'ja')}を追加して`
      : `「…」という${part('ja')}の${sectionPhrase(o.type, 'ja')}を追加して`,
    en: button
      ? `Add a ${sectionPhrase(o.type, 'en').slice(4)} with a "…" button`
      : `Add a ${sectionPhrase(o.type, 'en').slice(4)} with the ${part('en')} "…"`,
    ko: button
      ? `"…" 버튼이 있는 ${sectionPhrase(o.type, 'ko')}을 추가해 주세요`
      : `"…" ${part('ko')}의 ${sectionPhrase(o.type, 'ko')}을 추가해 주세요`,
  };
  return {
    ja: `依頼の${part('ja')}が、追加する部品のものか、今ある部品のものか決まりません。追加する部品のものなら 1 つの文で（例：${made.ja}）、今ある部品のものなら部品の名前を付けて（例：メインビジュアルの${part('ja')}を…に変えて）、もう一度依頼してください。`,
    en: `It isn't clear whether the ${part('en')} belongs to the new section or to one that is already there. For the new section, say it in one sentence (for example: ${made.en}). For an existing section, name it (for example: Change the hero ${part('en')} to …). Then ask again.`,
    ko: `요청의 ${part('ko')}이(가) 새로 추가할 섹션의 것인지, 지금 있는 섹션의 것인지 정할 수 없습니다. 새 섹션의 것이면 한 문장으로(예: ${made.ko}), 지금 있는 섹션의 것이면 섹션 이름을 붙여서(예: 메인 비주얼의 ${part('ko')}을(를) …로 바꿔 주세요) 다시 요청해 주세요.`,
  };
}

/** A section, a part or a quoted text goes somewhere, and it isn't clear whether it is new */
function addOrChangeQuestion(what: PutPart): Record<Loc, string> {
  if (what === 'section')
    return {
      ja: '新しい部品を追加するのか、今ある部品を動かすのかが読み取れませんでした。追加するなら「追加して」、動かすなら「一番上に移動して」のように場所も書いて、もう一度依頼してください。',
      en: 'It isn\'t clear whether to add a new section or to move the one that is already there. To add one, write "add". To move it, say where (for example: to the top). Then ask again.',
      ko: '새 섹션을 추가할지, 지금 있는 섹션을 옮길지 알 수 없습니다. 추가하려면 "추가해 주세요", 옮기려면 "맨 위로 옮겨 주세요"처럼 위치도 적어서 다시 요청해 주세요.',
    };
  if (what === 'wording')
    return {
      ja: 'かっこの中の文言を、新しい項目として追加するのか、今ある文言と入れ替えるのかが読み取れませんでした。「「…」という項目を追加して」や「見出しを「…」に変えて」のように書いて、もう一度依頼してください。',
      en: 'It isn\'t clear whether the quoted text is for a new item or replaces wording that is already there. Write, for example, Add an item called "…", or Change the heading to "…", and ask again.',
      ko: '따옴표 안의 문구를 새 항목으로 추가할지, 지금 있는 문구와 바꿀지 알 수 없습니다. "…"라는 항목을 추가해 주세요 또는 제목을 "…"로 바꿔 주세요처럼 적어서 다시 요청해 주세요.',
    };
  const part = (l: Loc) =>
    what === 'cta' ? { ja: 'ボタン', en: 'button', ko: '버튼' }[l] : labels([what], l);
  return {
    ja: `依頼の${part('ja')}を、新しく追加するのか、今あるものを変えるのかが読み取れませんでした。新しく追加するなら「追加して」、今あるものを変えるなら「変えて」と書いて、もう一度依頼してください。`,
    en: `It isn't clear whether the request adds something new (${part('en')}) or changes what is already there. Write "add" for something new or "change" for what is there, and ask again.`,
    ko: `요청의 ${part('ko')}을(를) 새로 추가할지, 지금 있는 것을 바꿀지 알 수 없습니다. 새로 추가하려면 "추가해 주세요", 지금 있는 것을 바꾸려면 "바꿔 주세요"라고 적어서 다시 요청해 주세요.`,
  };
}

/** The page or section that quoted wording names as the target of a link ("「製品」にリンク", 'linking to "Our story"') */
function namedTarget(
  v: string,
  page: Page | undefined,
  doc: SiteDocument,
): Record<string, string> | Asked {
  const ref = quotedPage(v);
  const exact = pagesFor({ text: ref.text, kind: null }, doc);
  const pages = exact.length ? exact : ref.kind ? pagesFor(ref, doc) : [];
  if (pages.length === 1) return { type: 'page', pageId: pages[0]!.id };
  const sections = (page?.sections ?? []).filter(
    (s) => quoted((s.props as { heading?: unknown }).heading) === quoted(v),
  );
  if (!pages.length && sections.length === 1)
    return { type: 'section', sectionId: sections[0]!.id };
  return linkPageQuestion(v, pages);
}

/** The destination of a button is none of the pages, or more than one */
function linkPageQuestion(text: string, found: Page[]): Asked {
  if (found.length) return pageRefQuestion(text, found);
  return {
    reason: 'page_not_found',
    question: {
      ja: `ボタンのリンク先「${text}」に当たるページが、このサイトにありません。このサイトのページならタイトルで、ほかのサイトなら URL（https://…）で書いて、もう一度依頼してください。`,
      en: `No page on this site matches the link target "${text}". Use the title of a page on this site, or the full address (https://…) of another site, and ask again.`,
      ko: `버튼의 링크 대상 "${text}"에 해당하는 페이지가 이 사이트에 없습니다. 이 사이트의 페이지는 제목으로, 다른 사이트는 URL(https://…)로 적어서 다시 요청해 주세요.`,
    },
  };
}

/** The section that a new button should link to is not there, or is one of several */
function linkSectionQuestion(type: SectionKind, found: Section[]): Asked {
  // "contact form section", "features section": some of the names already have the word
  const w = {
    ja: sectionPhrase(type, 'ja'),
    en: sectionPhrase(type, 'en').replace(/^the /, ''),
    ko: sectionPhrase(type, 'ko'),
  };
  return found.length
    ? {
        reason: 'link_target_ambiguous',
        question: {
          ja: `このページに${w.ja}が ${found.length} つあるため、ボタンのリンク先を 1 つに決められません。リンク先の部品の見出しを「」で囲んで書いて、もう一度依頼してください。`,
          en: `This page has ${found.length} ${w.en}s, so it isn't clear which one the button should link to. Put the heading of that section in quotes and ask again.`,
          ko: `이 페이지에 ${w.ko}이 ${found.length}개 있어 버튼 링크를 하나로 정할 수 없습니다. 연결할 섹션의 제목을 따옴표로 감싸서 다시 요청해 주세요.`,
        },
      }
    : {
        reason: 'link_target_not_found',
        question: {
          ja: `ボタンのリンク先の${w.ja}が、このページにありません。リンク先のページか部品を書いて、もう一度依頼してください。`,
          en: `This page has no ${w.en} for the button to link to. Name the page or section to link to, and ask again.`,
          ko: `버튼을 연결할 ${w.ko}이 이 페이지에 없습니다. 연결할 페이지나 섹션을 적어서 다시 요청해 주세요.`,
        },
      };
}

/** 依頼の文のページの名指しに当たるページ（種類か、タイトル・URL） */
export function pagesFor(ref: { text: string; kind: string | null }, doc: SiteDocument): Page[] {
  if (ref.kind) return doc.pages.filter((p) => p.kind === ref.kind);
  const t = norm(ref.text).toLowerCase();
  return doc.pages.filter(
    (p) => norm(p.title).toLowerCase() === t || norm(p.slug).toLowerCase() === t,
  );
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
const idsOf = (list: Comp[]) => list.map((c) => c.section.id);

/** A color as the result of a change ("青くして", "Make it blue"). A color of something ("the blue heading") only names it */
const COLOR_NAMES = {
  ja: '(?<![余空告面漂潔])[青赤白黒緑黄紫紺]|ブルー|レッド|グリーン|イエロー|オレンジ|ピンク|ベージュ|ネイビー|グレー|ブラウン|ゴールド|シルバー|ホワイト|ブラック|パープル|色',
  en: 'blue|navy|red|green|yellow|orange|purple|violet|pink|brown|beige|gr[ae]y|black|white|gold|silver|colou?rs?',
  ko: '(?:파랗|빨갛|하얗|까맣|노랗|검|희|푸르|붉)게|(?:(?<!검)색|블루|레드|그린|핑크|베이지|네이비|그레이|블랙|화이트)(?:으로|로)',
};
const COLOR_RESULT = new RegExp(
  [
    `(?:${COLOR_NAMES.ja})(?:っぽ)?(?:く|に)(?=\\s*(?:[しすせ]|変|塗|な[るり]|統一))`,
    `\\b(?:make|turn|paint|colou?r|tint|change|set)\\b[^.;,!?\\n]*?\\b(?:${COLOR_NAMES.en})\\b(?=\\s*(?:$|[.,;!?\\n]|(?:and|but|please|on|in|for|instead|again)\\b))`,
    COLOR_NAMES.ko,
  ].join('|'),
  'i',
);
/** An unquoted replacement that only says a look ("見出しを青色にして", "見出しを太字にして") */
const LOOK_ONLY = new RegExp(
  `^(?:太字|斜体|bold|italics?|굵은\\s*글씨|(?:[ぁ-んァ-ヶー一-龠]{0,4}(?:色|${COLOR_NAMES.ja}))|(?:(?:a|dark|light|bright|deep|pale)\\s+)*(?:${COLOR_NAMES.en})|[가-힣]{0,4}색)$`,
  'i',
);
/** The size or the weight of a text. "見出しを大きく変えて" is about how much it changes */
const SIZE_RESULT =
  /(?:大き|小さ|太|細)く(?!\s*(?:変|見直|改|書き))|太字に|\b(?:bigger|larger|smaller|bolder|thicker|thinner)\b|(?:크게|작게)(?!\s*(?:바[꾸꿔]|변경|수정))|굵게/i;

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

/** 名指しした部品の種類・今の文言で絞る（合う部品がなければ絞らない）. `byName`: they were found by their name */
function narrow(
  comps: Comp[],
  intent: EditIntent,
  byName = false,
): { list: Comp[]; narrowed: boolean } {
  let list = comps;
  let narrowed = byName;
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
    ...intent.literals
      .filter(
        (l) =>
          currentReference(l) && !(l.field === 'ctaAction' && intent.structure.includes('add')),
      )
      .flatMap((l) => l.values),
  ].map(quoted);
  if (refs.length) {
    const hit = list.filter((c) => textsOf(c.section.props).some((t) => refs.includes(quoted(t))));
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

/** 許可の組（P1-A-004 の 7 回目）：書き換えのパス・顔ぶれ・付け外し・値・位置 */
interface Grant {
  permit: string[];
  membership: Membership[];
  presence: Presence[];
  values: ValueRule[];
  positions: PositionRule[];
}
type Asked = { reason: string; question: Record<Loc, string> };
type Got = Grant | Asked;
const grant = (g: Partial<Grant>): Grant => ({
  permit: [],
  membership: [],
  presence: [],
  values: [],
  positions: [],
  ...g,
});
const isAsked = (g: unknown): g is Asked => !!g && typeof g === 'object' && 'question' in g;

/**
 * 項目の操作の向き（依頼の言葉から。なければ書き換え）。違う向きが 2 つ以上なら 'mixed'（確かめる。画像の「消して足す」は
 * 差し替え＝書き換え）
 */
function opOf(intent: EditIntent, f: FieldKind | 'cta'): OpKind | 'mixed' {
  const ks = [...new Set(intent.fieldOps[f] ?? [])];
  if (!ks.length) return 'update';
  if (ks.length === 1) return ks[0]!;
  if (f === 'image' && ks.every((k) => k === 'add' || k === 'remove')) return 'update';
  return 'mixed';
}

const OP_WORD: Record<OpKind, Record<Loc, string>> = {
  update: { ja: '変更', en: 'change', ko: '변경' },
  add: { ja: '追加', en: 'add', ko: '추가' },
  remove: { ja: '削除', en: 'remove', ko: '삭제' },
  move: { ja: '移動', en: 'move', ko: '이동' },
  hide: { ja: '非表示', en: 'hide', ko: '숨기기' },
  show: { ja: '再表示', en: 'show', ko: '다시 표시' },
};
const DEVICE_WORD: Record<Device, Record<Loc, string>> = {
  mobile: { ja: 'スマホ', en: 'mobile', ko: '모바일' },
  desktop: { ja: 'PC', en: 'desktop', ko: 'PC' },
};
const aOrAn = (word: string) => `${/^[aeiou]|^SEO/.test(word) ? 'an' : 'a'} ${word}`;

function familyLabel(f: FamilyKey, loc: Loc): string {
  if (f === 'cta') return { ja: 'ボタン', en: 'button', ko: '버튼' }[loc];
  if (f === 'section') return { ja: '部品', en: 'section', ko: '섹션' }[loc];
  if (f === 'page') return { ja: 'ページ', en: 'page', ko: '페이지' }[loc];
  return FIELD_LABEL[f][loc];
}

/** 型で表せない操作（見出しの移動・3D の非表示・テーマの削除など） */
function opUnsupported(f: FamilyKey, op: OpKind): Asked {
  const q = (loc: Loc) => familyLabel(f, loc);
  // What belongs to a page or the site has no section to move or to hide in its place
  const bySection =
    ['move', 'hide', 'show'].includes(op) && !(['page', ...SITE_FIELDS] as string[]).includes(f);
  return {
    reason: 'op_unsupported',
    question: {
      ja: `${q('ja')}の${OP_WORD[op].ja}は、このサイトの部品の型では表せないため、そのままでは行えません。${bySection ? `${q('ja')}だけの移動・非表示はできないので、部品ごとの移動・非表示として` : '変える内容を書き直して'}、もう一度依頼してください。`,
      en: `The AI can't ${op === 'update' ? `change the ${q('en')} that way` : `${OP_WORD[op].en} the ${q('en')} separately`}. ${bySection ? 'Move or hide the whole section instead' : 'Rephrase what should change'}, and ask again.`,
      ko: `${q('ko')}의 ${OP_WORD[op].ko}은(는) 이 사이트의 섹션 형식으로 나타낼 수 없어 그대로는 할 수 없습니다. ${bySection ? '섹션째 이동·숨기기로' : '바꿀 내용을 고쳐서'} 다시 요청해 주세요.`,
    },
  };
}

function mixedOps(f: FamilyKey): Asked {
  const q = (loc: Loc) => familyLabel(f, loc);
  return {
    reason: 'op_conflict',
    question: {
      ja: `${q('ja')}を追加・削除・移動などのどれにするのか、読み取れませんでした（違う操作が一緒に書かれています）。操作を 1 つに決めて、もう一度依頼してください。`,
      en: `It isn't clear which change the ${q('en')} needs (the request mixes adding, removing, moving or hiding). Choose one and ask again.`,
      ko: `${q('ko')}을(를) 추가·삭제·이동 중 무엇으로 할지 알 수 없습니다(서로 다른 작업이 함께 적혀 있습니다). 하나로 정해서 다시 요청해 주세요.`,
    },
  };
}

/** 求めた状態がもう文書にある（画像がある所への追加・ない画像の削除・既に隠れた部品を隠す） */
function alreadyQuestion(
  f: FamilyKey,
  state: 'present' | 'absent' | 'hidden' | 'shown',
  devices: Device[] = [],
): Asked {
  const q = (loc: Loc) => familyLabel(f, loc);
  const dev = (loc: Loc) =>
    devices.length ? devices.map((d) => DEVICE_WORD[d][loc]).join(loc === 'ja' ? '・' : ', ') : '';
  // 'Add "free shipping" to the body': the wording is meant to become a part of the text, not to take its place
  const name = f === 'body' ? '本文' : q('ja');
  const words: Record<Loc, string> =
    f === 'body' || f === 'subheading'
      ? {
          ja: `今の文に言葉を足すなら、次のように書いてください：${name}を「…」を入れて書き直して。`,
          en: ` To work words into it, write: Rewrite the ${q('en')} to include "…".`,
          ko: ` 지금 글에 말을 넣으려면 이렇게 적어 주세요: "…"이(가) 들어가도록 ${q('ko')}을(를) 고쳐 주세요.`,
        }
      : { ja: '', en: '', ko: '' };
  const text: Record<Loc, string> =
    state === 'present'
      ? {
          ja: `${q('ja')}はもうあります（この部品の${q('ja')}は1つだけです）。今の${q('ja')}を差し替えますか？ 差し替えるなら「${name}を…に変えて」と書いて、もう一度依頼してください。${words.ja}`,
          en: `This section already has ${aOrAn(q('en'))}, and it can have only one. Should the current one change? If so, write "Change the ${q('en')} to …" and ask again.${words.en}`,
          ko: `${q('ko')}이(가) 이미 있습니다(이 섹션의 ${q('ko')}은(는) 하나뿐입니다). 지금 ${q('ko')}을(를) 바꿀까요? 바꾸려면 "${q('ko')}을(를) …로 바꿔 주세요"라고 다시 요청해 주세요.${words.ko}`,
        }
      : state === 'absent'
        ? {
            ja: `${q('ja')}はもうありません。削除するものがないため、変更しませんでした。別の対象を書いて、もう一度依頼してください。`,
            en: `There is no ${q('en')} to remove. Name another target and ask again.`,
            ko: `삭제할 ${q('ko')}이(가) 없습니다. 다른 대상을 적어서 다시 요청해 주세요.`,
          }
        : {
            ja: `${q('ja')}は${dev('ja') ? `${dev('ja')}で` : ''}既に${state === 'hidden' ? '非表示' : '表示'}になっています。${state === 'hidden' ? '表示に戻しますか、それとも別の端末で隠しますか' : '別の部品・端末のことですか'}？ 端末（スマホ・PC）と、隠すか表示するかを書いて、もう一度依頼してください。`,
            en: `The ${q('en')} is already ${state === 'hidden' ? 'hidden' : 'shown'}${dev('en') ? ` on ${dev('en')}` : ''}. Did you mean to ${state === 'hidden' ? 'show it again, or hide it on another device' : 'change another section or device'}? Name the device (mobile or desktop) and whether to hide or show, and ask again.`,
            ko: `${q('ko')}은(는) ${dev('ko') ? `${dev('ko')}에서 ` : ''}이미 ${state === 'hidden' ? '숨겨져' : '표시되어'} 있습니다. 기기(모바일·PC)와 숨길지 표시할지를 적어서 다시 요청해 주세요.`,
          };
  return {
    reason: state === 'hidden' || state === 'shown' ? 'already_in_state' : `already_${state}`,
    question: text,
  };
}

/** 一覧の項目の呼び方（確かめの質問用） */
const COLLECTION_WORD: Record<string, Record<Loc, string>> = {
  fields: { ja: '入力欄', en: 'field', ko: '입력란' },
  items: { ja: '項目', en: 'item', ko: '항목' },
  rows: { ja: '行', en: 'row', ko: '행' },
  images: { ja: '画像', en: 'image', ko: '이미지' },
  navigation: { ja: 'メニューの項目', en: 'menu item', ko: '메뉴 항목' },
};
const memberTexts = (m: Record<string, unknown>) =>
  ['label', 'title', 'question', 'name', 'alt', 'caption', 'summary']
    .map((k) => m[k])
    .filter((v): v is string => typeof v === 'string');
const ALL_WORD = /\ball\b|\bevery\b|\beach\b|すべて|全て|全部|모든|전부|다\s/i;

/**
 * 一覧（メニューの項目・フォームの入力欄・特長などの項目・ギャラリーの画像）の操作。書き換え：今ある項目の中身だけ（名指し
 * した項目があればそれだけ。顔ぶれは変えない）。追加：顔ぶれの追加だけ（数を決める。今ある項目は変えない）。削除：名指しした
 * 項目だけ（今の文言で。決まらなければ確かめる。下限を割る削除も確かめる）。移動：名指しした項目の並べ替え（ほかの相対の順は
 * 守る）。隠す・表示：一覧の項目にはないので確かめる
 */
function collectionGrant(
  fam: FamilyKey,
  word: keyof typeof COLLECTION_WORD,
  base: string,
  members: Record<string, unknown>[],
  op: OpKind,
  intent: EditIntent,
  opts: { min?: number; appendOnly?: boolean; navTargets?: string[] } = {},
): Got {
  const names = [
    ...intent.references,
    ...intent.literals.filter((l) => l.quoted).flatMap((l) => l.values),
  ].map(quoted);
  const ids = members.map((m) => String(m.id));
  const named = members
    .filter((m) => memberTexts(m).some((t) => names.includes(quoted(t))))
    .map((m) => String(m.id));
  const w = COLLECTION_WORD[word]!;
  const list = (l: Loc) =>
    listed(
      members.slice(0, 8).flatMap((m) =>
        memberTexts(m)
          .slice(0, 1)
          .map((x) => inQuotes(x, l)),
      ),
      l,
    );
  switch (op) {
    case 'update':
      return grant({ permit: (named.length ? named : ids).map((id) => `${base}[${id}]`) });
    case 'add':
      return grant({
        membership: [
          {
            path: `${base}[]`,
            mode: 'add',
            create: {
              count: { min: intent.quantity.min, max: intent.quantity.max },
              ...(opts.appendOnly || [intent.destination, intent.newPlace].includes('last')
                ? { appendOnly: true }
                : {}),
              ...(typeof intent.newPlace === 'number' &&
              !opts.appendOnly &&
              intent.newPlace <= members.length + 1
                ? { at: intent.newPlace - 1 }
                : {}),
              ...(opts.navTargets ? { navTargets: opts.navTargets } : {}),
              // メニューの項目は行き先ごとの数（節を合わせても、行き先ごとの数を保つ。9 回目）
              ...(opts.navTargets?.length === 1
                ? {
                    byType: {
                      [opts.navTargets[0]!]: { min: intent.quantity.min, max: intent.quantity.max },
                    },
                  }
                : {}),
            },
          },
        ],
      });
    case 'remove': {
      const all = !named.length && ALL_WORD.test(intent.changeText);
      const removed = all ? ids : named;
      if (!removed.length)
        return {
          reason: 'member_unresolved',
          question: {
            ja: `どの${w.ja}を削除しますか？ 候補：${list('ja')}。削除する${w.ja}の今の名前を「」で囲んで書いて、もう一度依頼してください。`,
            en: `Which ${w.en} should be removed? Candidates: ${list('en')}. Put the current name of the ${w.en} in quotes and ask again.`,
            ko: `어느 ${w.ko}을(를) 삭제할까요? 후보: ${list('ko')}. 삭제할 ${w.ko}의 현재 이름을 따옴표로 감싸서 다시 요청해 주세요.`,
          },
        };
      if (ids.length - removed.length < (opts.min ?? 0))
        return {
          reason: 'collection_min',
          question: {
            ja: `${familyLabel(fam, 'ja')}には${w.ja}が${opts.min}つ以上必要なので、すべては削除できません。残す${w.ja}を決めて、削除する${w.ja}の今の名前（候補：${list('ja')}）を書いて、もう一度依頼してください。`,
            en: `The ${familyLabel(fam, 'en')} needs at least ${opts.min} ${w.en}, so not every ${w.en} can be removed. Name the ${w.en} to remove (candidates: ${list('en')}) and ask again.`,
            ko: `${familyLabel(fam, 'ko')}에는 ${w.ko}이(가) ${opts.min}개 이상 필요해서 모두 삭제할 수 없습니다. 삭제할 ${w.ko}의 현재 이름(후보: ${list('ko')})을 적어서 다시 요청해 주세요.`,
          },
        };
      return grant({
        membership: [{ path: `${base}[]`, mode: 'remove', ids: removed, mustRemove: removed }],
      });
    }
    case 'move':
      return grant({
        membership: [
          { path: `${base}[]`, mode: 'reorder', ...(named.length ? { ids: named } : {}) },
        ],
      });
    default:
      return opUnsupported(fam, op);
  }
}

/** 1 つだけの値の場所（メインビジュアルの画像・ロゴ）の操作 */
function slotGrant(
  f: FamilyKey,
  path: string,
  op: OpKind,
  doc: SiteDocument,
  notFound: () => Got,
): Got {
  const present = valueAt(doc, path) !== undefined;
  switch (op) {
    case 'update':
      // 差し替え・書き換えは今ある値だけ（ない画像の「差し替え」は、見つからないとして確かめる。追加は add）
      return present
        ? grant({ permit: [path], values: [{ path, expect: { kind: 'present' } }] })
        : notFound();
    case 'remove':
      return present
        ? grant({ presence: [{ path, mode: 'remove' }] })
        : alreadyQuestion(f, 'absent');
    case 'add':
      return present ? alreadyQuestion(f, 'present') : grant({ presence: [{ path, mode: 'add' }] });
    default:
      return opUnsupported(f, op);
  }
}

/** 部品の表示・非表示：その端末の hidden の葉と、向きの値（今と同じ状態しか頼んでいなければ確かめる） */
function visibilityGrant(targets: Comp[], show: boolean, devices: Device[], f: FamilyKey): Got {
  const devs = devices.length ? devices : BOTH_DEVICES;
  const want = !show;
  const pairs = targets.flatMap((t) =>
    devs.map((d) => ({
      now: !!(t.section.layout as Record<string, { hidden?: boolean } | undefined> | undefined)?.[d]
        ?.hidden,
      path: `${sectionBase(t)}.layout.${d}.hidden`,
    })),
  );
  if (pairs.every((x) => x.now === want))
    return alreadyQuestion(f, want ? 'hidden' : 'shown', devices.length ? devs : []);
  return grant({
    permit: pairs.map((x) => x.path),
    values: pairs.map((x) => ({
      path: x.path,
      expect: { kind: 'bool', value: want },
      required: true as const,
    })),
  });
}

/** 部品の種類ごとの画像の場所 */
const IMAGE_SLOT: Partial<Record<string, 'media' | 'images' | 'items'>> = {
  hero: 'media',
  gallery: 'images',
  cases: 'items',
};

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
    : { parts: [], unmapped: [], general: [] };
  if (!detail.parts.length && detail.unmapped.length && restricted)
    return {
      reason: 'subfield_unresolved',
      question: {
        ja: `依頼の${labels([f], 'ja')}の中の「${detail.unmapped.join('」「')}」が、どの項目か決められませんでした。変える項目（例：${SUBFIELD_EXAMPLE[f as FamilyWithDetail]?.ja ?? labels([f], 'ja')}）を書いて、もう一度依頼してください。`,
        en: `It isn't clear which part of the ${labels([f], 'en')} "${detail.unmapped.join('", "')}" refers to. Name the setting to change (for example, ${SUBFIELD_EXAMPLE[f as FamilyWithDetail]?.en ?? labels([f], 'en')}) and ask again.`,
        ko: `요청한 ${labels([f], 'ko')}의 "${detail.unmapped.join('", "')}"이(가) 어느 항목인지 정하지 못했습니다. 바꿀 항목(예: ${SUBFIELD_EXAMPLE[f as FamilyWithDetail]?.ko ?? labels([f], 'ko')})을 적어서 다시 요청해 주세요.`,
      },
    };
  // 数値・倍率の依頼（「回転だけ半分に」「回転を 3 に」）では、総称の言葉から読んだ項目を、その中の数値の項目だけに絞る
  // （回転の速さだけ。自動回転のオン・オフは、別に頼まれなければ許さない。P1-A-004 の 8 回目）。数値の項目がなければ、
  // 絞らない（値の決まりが当てる項目を決められなければ、値の決まりの側で確かめる）
  const numericRefinement = intent.numbers.length > 0 || intent.factor !== null;
  const within = (bases: string[]) =>
    detail.parts.length
      ? bases.flatMap((b) => {
          const exact = detail.parts
            .filter((x) => !detail.general.includes(x))
            .map((x) => `${b}.${x}`);
          const general = detail.parts
            .filter((x) => detail.general.includes(x))
            .map((x) => `${b}.${x}`);
          if (!numericRefinement || !general.length) return [...exact, ...general];
          const numeric = general.flatMap((p) => numericLeaves(valueAt(doc, p), p));
          return [...exact, ...(numeric.length ? numeric : general)];
        })
      : bases;
  const notFound = (): Got => ({
    reason: 'field_not_found',
    question: notFoundQuestion(
      [f],
      areaOf(
        named,
        pages.map((p) => `page:${p.id}`),
      ),
      doc,
    ),
  });
  const many = (cands: Comp[]): Got => ({
    reason: 'ambiguous_target',
    question: whichQuestion([f], cands),
  });
  const whichPage = (list: Page[]): Got => ({
    reason: 'ambiguous_target',
    question: {
      ja: `どのページの${labels([f], 'ja')}を変えますか？ 候補：${list.map((p) => `「${p.title}」`).join('、')}。ページを選んで、もう一度依頼してください。`,
      en: `Which page's ${labels([f], 'en')} should change? Candidates: ${list.map((p) => `"${p.title}"`).join(', ')}. Select the page and ask again.`,
      ko: `어느 페이지의 ${labels([f], 'ko')}을(를) 바꿀까요? 후보: ${list.map((p) => `"${p.title}"`).join(', ')}. 페이지를 선택하고 다시 요청해 주세요.`,
    },
  });
  const read = opOf(intent, f);
  if (read === 'mixed') return mixedOps(f);
  // 3D のカメラ・照明を「動かす」（カメラを近づける・ライトを動かす）は、部分の値の変更（部品の移動ではない）
  const op: OpKind =
    read === 'move' && f === 'scene' && (detail.parts.length > 0 || intent.trends.length > 0)
      ? 'update'
      : read;
  // 操作の一覧で「確かめる」と決めた組み合わせは、項目ごとの処理より前に確かめる（一覧を唯一の境界にする。項目ごとの
  // 処理が後から許可を足しても、表せない操作に許可を与えない。P1-A-004 の 7 回目）
  if (opClarifies(f, op))
    return OPERATION_INVENTORY[f][op].startsWith('clarify:field_not_found')
      ? notFound()
      : opUnsupported(f, op);
  switch (f) {
    case 'scene': {
      if (op === 'move' || op === 'hide' || op === 'show') return opUnsupported('scene', op);
      if (op === 'add') {
        // 3D の演出のないページに足すだけ（今ある 3D の書き換えにしない）。部分の追加は表せない
        if (detail.parts.length) return opUnsupported('scene', op);
        const without = pages.filter((p) => !p.scene);
        if (!without.length) return alreadyQuestion('scene', 'present');
        const picked = one(without);
        if (!picked) return whichPage(without);
        return grant({
          presence: picked.map((p) => ({ path: `pages[${p.id}].scene`, mode: 'add' })),
        });
      }
      const withScene = pages.filter((p) => p.scene);
      if (!withScene.length)
        return op === 'remove' ? alreadyQuestion('scene', 'absent') : notFound();
      const picked = one(withScene);
      if (!picked) return whichPage(withScene);
      if (op === 'remove') {
        // 3D の演出ごとの削除。部分は、型で消せるもの（モデル・代替画像・注釈・手順・スマホの設定）だけ
        if (!detail.parts.length)
          return grant({
            presence: picked.map((p) => ({ path: `pages[${p.id}].scene`, mode: 'remove' })),
          });
        const optional = ['model', 'fallbackImage', 'hotspots', 'steps', 'mobile'];
        if (!detail.parts.every((x) => optional.includes(x))) return opUnsupported('scene', op);
        const pres = picked.flatMap((p) =>
          detail.parts
            .filter((x) => valueAt(doc, `pages[${p.id}].scene.${x}`) !== undefined)
            .map((x): Presence => ({ path: `pages[${p.id}].scene.${x}`, mode: 'remove' })),
        );
        return pres.length ? grant({ presence: pres }) : alreadyQuestion('scene', 'absent');
      }
      // 書き換え：名指しした部分だけ（3D の演出は残す）
      return grant({
        permit: within(picked.map((p) => `pages[${p.id}].scene`)),
        values: picked.map((p) => ({ path: `pages[${p.id}].scene`, expect: { kind: 'present' } })),
      });
    }
    case 'theme':
      // 色・フォント・余白・角丸はいつも値がある（「色を足す」は書き換え）。削除・移動・非表示は表せない
      return op === 'update' || op === 'add'
        ? grant({ permit: within(['theme']) })
        : opUnsupported('theme', op);
    case 'navigation': {
      // 足すメニューの項目の行き先：名指ししたページ（1 つに決まらなければ確かめる。P1-A-004 の 7 回目の行列）
      const refs =
        op === 'add'
          ? intent.pageRefs.filter((r) => r.role !== 'keep' && r.role !== 'created')
          : [];
      const navTargets: string[] = [];
      for (const r of refs) {
        const found = pagesFor(r, doc);
        if (found.length !== 1) return pageRefQuestion(r.text, found);
        navTargets.push(found[0]!.id);
      }
      // 1 つの節で行き先を 2 つ以上名指しした追加（「製品ページと問い合わせのページの項目を足して」）は、行き先ごとの数を
      // 結び付けられないので確かめる（行き先の和で確かめると、同じ行き先への 2 つの項目を通す。P1-A-004 の 9 回目）
      if (op === 'add' && new Set(navTargets).size >= 2)
        return { reason: 'create_binding_unresolved', question: createBindingQuestion() };
      return collectionGrant(
        'navigation',
        'navigation',
        'navigation.items',
        doc.navigation.items,
        op,
        intent,
        {
          appendOnly: true,
          ...(navTargets.length ? { navTargets } : {}),
        },
      );
    }
    case 'pageTitle': {
      if (op !== 'update') return opUnsupported('pageTitle', op);
      const picked = one(pages);
      if (!picked) return whichPage(pages);
      const ids = new Set(picked.map((p) => p.id));
      return grant({
        permit: [
          ...picked.map((p) => `pages[${p.id}].title`),
          ...doc.navigation.items
            .filter((n) => ids.has(n.pageId))
            .map((n) => `navigation.items[${n.id}].label`),
        ],
      });
    }
    case 'slug':
    case 'seo': {
      if (op !== 'update') return opUnsupported(f, op);
      const picked = one(pages);
      if (!picked) return whichPage(pages);
      return grant({
        permit: picked.flatMap((p) =>
          f === 'slug'
            ? [`pages[${p.id}].slug`]
            : [`pages[${p.id}].seo`, `pages[${p.id}].description`],
        ),
      });
    }
    case 'items': {
      const cands = intent.broad ? named.list.filter((c) => hasItems(c.section)) : itemsComp;
      if (!cands.length) return notFound();
      if (!intent.broad && cands.length > 1) return many(cands);
      if (cands.length > 1 && op !== 'update') return many(cands);
      const out = grant({});
      for (const c of cands) {
        const props = c.section.props as Record<string, unknown>;
        const key = Array.isArray(props.items) ? 'items' : 'rows';
        const g = collectionGrant(
          'items',
          key,
          `${sectionBase(c)}.props.${key}`,
          props[key] as Record<string, unknown>[],
          op,
          intent,
        );
        if (isAsked(g)) return g;
        out.permit.push(...g.permit);
        out.membership.push(...g.membership);
      }
      return out;
    }
    case 'image': {
      // ロゴ（テーマ）
      if (/\blogo\b|ロゴ|로고/i.test(intent.changeText))
        return slotGrant('image', 'theme.logo', op, doc, notFound);
      const cands = named.list.filter((c) => IMAGE_SLOT[c.section.type]);
      if (!cands.length) return notFound();
      const picked = one(cands);
      if (!picked) return many(cands);
      if (picked.length > 1 && op !== 'update') return many(cands);
      const out = grant({});
      for (const c of picked) {
        const props = c.section.props as Record<string, unknown>;
        const slot = IMAGE_SLOT[c.section.type]!;
        // 広い依頼の書き換えは、画像のある部品だけ
        if (picked.length > 1 && slot === 'media' && props.media === undefined) continue;
        let g: Got;
        if (slot === 'media')
          g = slotGrant('image', `${sectionBase(c)}.props.media`, op, doc, notFound);
        else if (slot === 'images')
          g = collectionGrant(
            'image',
            'images',
            `${sectionBase(c)}.props.images`,
            props.images as Record<string, unknown>[],
            op,
            intent,
          );
        else {
          // 事例の項目ごとの画像：書き換えは今ある画像だけ（消さない）。追加・削除はどの項目か決まらないので確かめる
          if (op !== 'update') return opUnsupported('image', op);
          const items = (props.items as { id: string; image?: unknown }[]).filter((i) => i.image);
          const paths = items.map((i) => `${sectionBase(c)}.props.items[${i.id}].image`);
          g = grant({
            permit: paths,
            values: paths.map((path) => ({ path, expect: { kind: 'present' } })),
          });
        }
        if (isAsked(g)) return g;
        out.permit.push(...g.permit);
        out.membership.push(...g.membership);
        out.presence.push(...g.presence);
        out.values.push(...g.values);
      }
      return out.permit.length + out.membership.length + out.presence.length ? out : notFound();
    }
    case 'form': {
      const cands = named.list.filter((c) => c.section.type === 'contact_form');
      if (!cands.length) return op === 'add' && !detail.parts.length ? notFound() : notFound();
      const picked = one(cands);
      if (!picked) return many(cands);
      if (picked.length > 1 && op !== 'update') return many(cands);
      const out = grant({});
      for (const c of picked) {
        const base = `${sectionBase(c)}.props`;
        const fields = (c.section.props as { fields: Record<string, unknown>[] }).fields;
        const parts = detail.parts;
        let g: Got;
        if (!parts.length) {
          // 部分を名指ししないフォーム：書き換えは今の入力欄の中身と文言（顔ぶれは変えない）。削除・移動・非表示は部品ごと
          if (op === 'update')
            g = grant({
              permit: [
                ...fields.map((x) => `${base}.fields[${String(x.id)}]`),
                `${base}.purpose`,
                `${base}.submitLabel`,
                `${base}.successMessage`,
              ],
            });
          else if (op === 'remove')
            g = grant({
              membership: [
                {
                  path: `pages[${c.page.id}].sections[]`,
                  mode: 'remove',
                  ids: [c.section.id],
                  mustRemove: [c.section.id],
                },
              ],
            });
          else if (op === 'add') g = alreadyQuestion('form', 'present');
          else if (op === 'hide' || op === 'show')
            g = visibilityGrant([c], op === 'show', devices, 'form');
          else g = grant(layoutGrant([c], ['order'], devices, true));
        } else if (parts.includes('fields')) {
          if (parts.length > 1 && op !== 'update') g = mixedOps('form');
          else
            g =
              op === 'update' && parts.length > 1
                ? grant({
                    permit: [
                      ...fields.map((x) => `${base}.fields[${String(x.id)}]`),
                      ...parts.filter((x) => x !== 'fields').map((x) => `${base}.${x}`),
                    ],
                  })
                : collectionGrant('form', 'fields', `${base}.fields`, fields, op, intent, {
                    min: 1,
                  });
        } else if (op === 'update') g = grant({ permit: parts.map((x) => `${base}.${x}`) });
        else g = opUnsupported('form', op);
        if (isAsked(g)) return g;
        out.permit.push(...g.permit);
        out.membership.push(...g.membership);
        out.values.push(...g.values);
      }
      return out;
    }
    case 'layout': {
      // 限定した依頼で、並び・表示を変える部品が名指しで 1 つに決まらなければ確かめる（選んだ範囲のすべての部品の表示・
      // 並びで代えない。P1-A-004 の 5 回目）
      if (restricted && !named.narrowed && named.list.length > 1) return many(named.list);
      const hide = intent.structure.includes('hide');
      const show = intent.structure.includes('show');
      if (hide && show) return mixedOps('layout');
      if (hide || show) return visibilityGrant(named.list, show, devices, 'layout');
      // 部品を名指し（または 1 つ）したときは、その部品だけを動かせる（ほかの部品の相対の順は変えない。6 回目）
      return grant(
        layoutGrant(
          named.list,
          intent.layoutAspects,
          devices,
          named.narrowed || named.list.length === 1,
        ),
      );
    }
    default:
      // 価格など、項目の場所が決まらない言葉
      return notFound();
  }
}

/** 同じページに同じ種類の部品が 2 つ以上ある名指し（「メインビジュアルだけを動かして」で 2 つ目も動かさない） */
function duplicateTypeQuestion(cands: Comp[]): Asked | null {
  for (const c of cands) {
    const same = cands.filter((x) => x.page.id === c.page.id && x.section.type === c.section.type);
    if (same.length > 1) {
      const list = (l: Loc) => compsLabel(same.slice(0, 6), l);
      return {
        reason: 'ambiguous_target',
        question: {
          ja: `このページには同じ種類の部品が複数あります。どの部品ですか？ 候補：${list('ja')}。部品を選ぶか、部品の今の見出しを「」で囲んで書いて、もう一度依頼してください。`,
          en: `This page has more than one ${sectionPhrase(c.section.type as SectionKind, 'en').slice(4)}. Which one? Candidates: ${list('en')}. Select the section or quote its current heading, and ask again.`,
          ko: `이 페이지에는 같은 종류의 섹션이 여러 개 있습니다. 어느 섹션인가요? 후보: ${list('ko')}. 섹션을 선택하거나 현재 제목을 따옴표로 감싸서 다시 요청해 주세요.`,
        },
      };
    }
  }
  return null;
}

/**
 * ほかの部品を基準にした移動（「CTA の下へ」）と先頭・末尾の位置の決まり。基準は、動かす部品を除いたページの部品から、
 * 種類・項目の言葉（CTA・本文・フォーム）・今の文言で 1 つに決める。基準の言葉は変える項目にしない。決まらない・向きの
 * 決まらない（next to）・もう満たしている移動は確かめる
 */
function positionRules(
  targets: Comp[],
  intent: EditIntent,
  devices: Device[],
  doc: SiteDocument,
  ids: string[] | null,
): PositionRule[] | Asked {
  const out: PositionRule[] = [];
  if (!intent.positions.length && !intent.destination && !intent.ordinal) return out;
  const pageIds = [...new Set(targets.map((t) => t.page.id))];
  const page = doc.pages.find((p) => p.id === pageIds[0]);
  if (pageIds.length !== 1 || !page)
    return {
      reason: 'position_target',
      question: structureQuestion(['move']),
    };
  const moving = ids ?? [];
  const device = devices.length === 1 ? devices[0]! : null;
  for (const pos of intent.positions) {
    const raw: Record<Loc, string> = pos.ref.selected
      ? { ja: 'この部品', en: 'this section', ko: '이 섹션' }
      : { ja: pos.raw, en: pos.raw, ko: pos.raw };
    if (pos.relation === 'adjacent')
      return {
        reason: 'relation_unclear',
        question: {
          ja: `「${raw.ja}」の上（前）と下（後）のどちらに${ids ? '動かし' : '追加し'}ますか？ 「…の上へ」「…の下へ」のように書いて、もう一度依頼してください。`,
          en: `Should it go above (before) or below (after) "${raw.en}"? Say "above …" or "below …" and ask again.`,
          ko: `"${raw.ko}"의 위(앞)와 아래(뒤) 중 어디${ids ? '로 옮길' : '에 추가할'}까요? "…위로" 또는 "…아래로"처럼 적어서 다시 요청해 주세요.`,
        },
      };
    const rest = page.sections.filter((s) => !moving.includes(s.id));
    const FIELD_TYPE: Record<string, string> = {
      cta: 'cta',
      ctaLabel: 'cta',
      body: 'text',
      form: 'contact_form',
    };
    const refs = pos.ref.selected
      ? rest.filter((s) => s.id === pos.ref.id)
      : pos.ref.name
        ? rest.filter((s) => nameKey(headingOf({ page, section: s })) === nameKey(pos.ref.name!))
        : pos.ref.type
          ? rest.filter((s) => s.type === pos.ref.type)
          : pos.ref.field
            ? rest.filter((s) => s.type === FIELD_TYPE[pos.ref.field!])
            : rest.filter((s) => textsOf(s.props).some((t) => quoted(t) === quoted(pos.ref.text)));
    if (refs.length !== 1)
      return {
        reason: refs.length ? 'ref_ambiguous' : 'ref_not_found',
        question: refs.length
          ? {
              ja: `基準の「${raw.ja}」に当たる部品が複数あります。どの部品の上・下か、部品の今の見出しを「」で囲んで書いて、もう一度依頼してください。`,
              en: `More than one section matches "${raw.en}". Quote the current heading of the section to place it before or after, and ask again.`,
              ko: `기준 "${raw.ko}"에 해당하는 섹션이 여러 개 있습니다. 위·아래의 기준이 될 섹션의 현재 제목을 따옴표로 감싸서 다시 요청해 주세요.`,
            }
          : {
              ja: `基準の「${raw.ja}」に当たる部品が、このページにありません。基準にする部品の名前か今の見出しを書いて、もう一度依頼してください。`,
              en: `No section matching "${raw.en}" was found on this page. Name the section to place it before or after (or quote its heading), and ask again.`,
              ko: `기준 "${raw.ko}"에 해당하는 섹션이 이 페이지에 없습니다. 기준이 될 섹션의 이름이나 현재 제목을 적어서 다시 요청해 주세요.`,
            },
      };
    out.push({ page: page.id, ids, ref: refs[0]!.id, relation: pos.relation, device });
  }
  if (intent.destination)
    out.push({ page: page.id, ids, ref: null, relation: intent.destination, device });
  if (intent.ordinal) {
    // Counted in the order that each device shows, which can be another one than the order of the list
    const nth = intent.ordinal;
    for (const d of device ? [device] : BOTH_DEVICES) {
      const others = effectiveOrder(doc, page.id, d).filter((id) => !moving.includes(id));
      if (nth > others.length + 1)
        return { reason: 'place_unclear', question: ordinalQuestion(nth) };
      if (others.slice(0, nth - 1).some((id) => hiddenOn(page, id, d)))
        return { reason: 'place_unclear', question: hiddenOrdinalQuestion(nth) };
    }
    out.push({ page: page.id, ids, ref: null, relation: 'nth', nth, device });
  }
  // もう満たしている移動（先頭の部品を先頭へ）は確かめる（逆向きの移動を成功にしない）。合成した依頼のほかの節に変更が
  // あるときは、確かめずに位置の決まりとして残す（resolveCompound）
  if (ids && !positionSatisfiedOk && out.every((r) => positionHolds(r, doc, doc)))
    return {
      reason: 'already_in_state',
      question: {
        ja: 'その部品は、もう依頼の位置にあります。別の位置・別の部品のことなら、それを書いて、もう一度依頼してください。',
        en: 'That section is already in the requested position. If you meant another position or section, say so and ask again.',
        ko: '그 섹션은 이미 요청한 위치에 있습니다. 다른 위치나 섹션이라면 적어서 다시 요청해 주세요.',
      },
    };
  return out;
}

/** 項目を名指ししない部品の単位の変更（追加・削除・移動・非表示・再表示）の範囲。決まらなければ null */
function structurePaths(
  intent: EditIntent,
  named: { list: Comp[]; narrowed: boolean },
  pages: Page[],
  devices: Device[],
  doc: SiteDocument,
  names: ReadonlySet<string> | null,
): Got | null {
  const out = grant({});
  const targets = named.narrowed ? named.list : named.list.length === 1 ? named.list : [];
  const kinds = new Set(intent.structure);
  // ページそのものの削除・移動・非表示（部品を名指しせず、ページを名指しした）：AI の編集に任せない（一覧の page の組）
  const pageOnly =
    !intent.sectionTypes.length &&
    !names &&
    !intent.addPage &&
    intent.pageRefs.some((r) => r.role === 'locator') &&
    PAGE_WORD.test(intent.changeText);
  const pageOp = (['remove', 'move', 'hide', 'show'] as const).find((k) => kinds.has(k));
  if (pageOnly && pageOp && opClarifies('page', pageOp)) return opUnsupported('page', pageOp);
  if (kinds.has('hide') && kinds.has('show')) return mixedOps('section');
  // 移動・非表示・再表示・削除：対象の部品は 1 つの種類ごとに 1 つ（同じ種類が 2 つあれば確かめる）
  if (targets.length && [...kinds].some((k) => k !== 'add')) {
    const dup = duplicateTypeQuestion(targets.filter((t) => !names?.has(t.section.id)));
    if (dup) return dup;
  }
  if (kinds.has('move')) {
    if (!targets.length) return null;
    const g = layoutGrant(targets, ['order'], devices, true);
    const pos = positionRules(
      targets,
      intent,
      devices,
      doc,
      targets.map((t) => t.section.id),
    );
    if (isAsked(pos)) return pos;
    out.permit.push(...g.permit);
    out.membership.push(...g.membership);
    out.positions.push(...pos);
  }
  if (kinds.has('hide') || kinds.has('show')) {
    if (!targets.length) return null;
    const g = visibilityGrant(targets, kinds.has('show'), devices, 'section');
    if (isAsked(g)) return g;
    out.permit.push(...g.permit);
    out.values.push(...g.values);
  }
  if (kinds.has('add')) {
    if (pages.length !== 1) return null;
    // 足す部品の種類と数（「よくある質問だけを 1 つ」）。種類を名指ししなければ数だけ
    const q = { min: intent.quantity.min, max: intent.quantity.max };
    // Only the types read as the thing to add. An owner ("to the features section") is never created: without a part to add
    // the request is asked about, not turned into a new section (P1-C-001)
    const types = intent.createdTypes.filter((t) => !intent.unresolvedSections.includes(t));
    // 名指しした部品の種類のうち、向きの読めないもの（「よくある質問の部品と特長の部品を追加」の片方）は、足す部品か
    // 決まらない。黙って追加の決まりから外さず（外すと、片方だけを足す出力を成功にする）確かめる（P1-A-004 の 9 回目）
    const unclear = intent.sectionTypes.filter((t) => intent.unresolvedSections.includes(t));
    if (unclear.length)
      return {
        reason: 'create_binding_unresolved',
        question: {
          ja: `依頼の部品の種類（${unclear.map((t) => sectionWord(t, 'ja')).join('・')}）を足すのかどうか、読み取れませんでした。足す部品を 1 つずつ、「…の部品を追加して」と書いて、もう一度依頼してください。`,
          en: `It isn't clear whether the ${unclear.map((t) => sectionWord(t, 'en')).join(', ')} section should be added. Ask for one addition at a time (for example: Add a … section) and ask again.`,
          ko: `요청의 섹션 종류(${unclear.map((t) => sectionWord(t, 'ko')).join('·')})를 추가하는지 알 수 없습니다. 추가할 섹션을 하나씩 "…섹션을 추가해 주세요"라고 적어서 다시 요청해 주세요.`,
        },
      };
    // 種類を名指ししない追加は、部品を足す言葉（部品・セクション・section・섹션 など）があるときだけ。足すものが読めない
    // 追加（「Add a title to the product page」）を、どの種類の部品でも 1 つ足してよい許可にしない（確かめる。P1-A-004 の
    // 7 回目の行列）
    if (hasOwner(intent)) return partUnresolvedQuestion(intent, named);
    if (!types.length && intent.plainSection !== 'created') return null;
    const count = {
      min: q.min * Math.max(1, types.length),
      max: q.max === null ? null : q.max * Math.max(1, types.length),
    };
    out.membership.push({
      path: `pages[${pages[0]!.id}].sections[]`,
      mode: 'add',
      create: {
        ...(types.length ? { byType: Object.fromEntries(types.map((t) => [t, q])) } : {}),
        count,
      },
    });
    // 位置を決めた追加（「特長の下によくある質問を足して」）
    const page = pages[0]!;
    const pos = positionRules(
      [{ page, section: page.sections[0] ?? ({ id: '' } as Section) }],
      intent,
      devices,
      doc,
      null,
    );
    if (isAsked(pos)) return pos;
    out.positions.push(...pos);
  }
  if (kinds.has('remove')) {
    if (targets.length !== 1)
      return targets.length
        ? { reason: 'ambiguous_target', question: whichQuestion([], targets) }
        : null;
    const t = targets[0]!;
    out.membership.push({
      path: `pages[${t.page.id}].sections[]`,
      mode: 'remove',
      ids: [t.section.id],
      mustRemove: [t.section.id],
    });
  }
  return out.permit.length || out.membership.length || out.values.length ? out : null;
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

/** ページの部品の、端末ごとの見え方の順（スマホ・PC の order が小さい順、同じなら共通の並びの順） */
/** 並びのデータ（部品の順と、端末ごとの order の値）。見た目の順が同じでも、並びを書き換えたかを見る */
function orderData(doc: SiteDocument, pageId: string, device: Device): string {
  const page = doc.pages.find((p) => p.id === pageId);
  if (!page) return '';
  return page.sections
    .map(
      (s) =>
        `${s.id}:${(s.layout as Record<string, { order?: number } | undefined> | undefined)?.[device]?.order ?? 0}`,
    )
    .join('\n');
}

function effectiveOrder(doc: SiteDocument, pageId: string, device: Device): string[] {
  const page = doc.pages.find((p) => p.id === pageId);
  if (!page) return [];
  return page.sections
    .map((s, i) => ({
      id: s.id,
      i,
      o:
        (s.layout as Record<string, { order?: number } | undefined> | undefined)?.[device]?.order ??
        0,
    }))
    .sort((a, b) => a.o - b.o || a.i - b.i)
    .map((x) => x.id);
}

const hiddenOn = (page: Page, id: string, device: Device): boolean =>
  !!page.sections.find((s) => s.id === id)?.layout?.[device]?.hidden;

/** 位置の決まりを満たすか（動かす部品が基準の直後・直前、または先頭・末尾にまとまってある） */
function positionHolds(rule: PositionRule, before: SiteDocument, after: SiteDocument): boolean {
  const added = () => {
    const was = new Set(before.pages.find((p) => p.id === rule.page)?.sections.map((s) => s.id));
    return (after.pages.find((p) => p.id === rule.page)?.sections ?? [])
      .map((s) => s.id)
      .filter((id) => !was.has(id));
  };
  const ids = rule.ids ?? added();
  // The place of an added section can't hold when nothing was added (P1-C-006)
  if (!ids.length) return rule.ids !== null;
  const devs: Device[] = rule.device ? [rule.device] : BOTH_DEVICES;
  return devs.every((d) => {
    const order = effectiveOrder(after, rule.page, d);
    const idx = ids.map((id) => order.indexOf(id)).sort((a, b) => a - b);
    if (idx.some((i) => i < 0)) return false;
    const contiguous = idx.every((v, k) => k === 0 || v === idx[k - 1]! + 1);
    if (!contiguous) return false;
    if (rule.relation === 'first') return idx[0] === 0;
    if (rule.relation === 'last') return idx[idx.length - 1] === order.length - 1;
    if (rule.relation === 'nth') return idx[0] === rule.nth! - 1;
    const r = order.indexOf(rule.ref!);
    if (r < 0) return false;
    return rule.relation === 'after' ? idx[0] === r + 1 : idx[idx.length - 1] === r - 1;
  });
}

/**
 * Whether the contract leaves a way to the place of a rule (P1-C-010). On one device a section moves by its number alone, and a tie goes
 * by the list: between two sections with neighboring numbers, as the studio writes them, there may be no number left. The numbers of the
 * other sections are not part of the request, so they never change for it
 */
function placeReachable(rule: PositionRule, c: EditContract, doc: SiteDocument): boolean {
  const page = doc.pages.find((p) => p.id === rule.page);
  if (!page || c.permit === null || positionHolds(rule, doc, doc)) return true;
  const { permit } = c;
  const isMoving = (id: string) => !!rule.ids?.includes(id);
  const others = page.sections.filter((s) => !isMoving(s.id));
  const number = (s: Section, d: Device) => s.layout?.[d]?.order ?? 0;
  /** `at`: how many of the others stand before the section in the list. No section: a new one, which gets any number */
  const fits = (d: Device, at: number, s?: Section) => {
    const shown = effectiveOrder(doc, page.id, d).filter((id) => !isMoving(id));
    const ref = shown.indexOf(rule.ref ?? '');
    const slot = {
      first: 0,
      last: shown.length,
      nth: (rule.nth ?? 1) - 1,
      before: ref,
      after: ref + 1,
    }[rule.relation];
    const place = (i: number) => others.findIndex((x) => x.id === shown[i]);
    const [prev, next] = [place(slot - 1), place(slot)];
    const low = prev < 0 ? -100 : number(others[prev]!, d) + (prev < at ? 0 : 1);
    const high = next < 0 ? 100 : number(others[next]!, d) - (next < at ? 1 : 0);
    const free = !s || pathAllowed(`pages[${page.id}].sections[${s.id}].layout.${d}.order`, permit);
    return free
      ? Math.max(low, -100) <= Math.min(high, 100)
      : low <= number(s, d) && number(s, d) <= high;
  };
  const devices = rule.device ? [rule.device] : BOTH_DEVICES;
  const moving = rule.ids ? page.sections.filter((s) => isMoving(s.id)) : [undefined];
  const anywhere =
    !rule.ids ||
    c.membership.some(
      (m) =>
        m.path === `pages[${page.id}].sections[]` &&
        m.mode === 'reorder' &&
        (!m.ids || rule.ids!.every((id) => m.ids!.includes(id))),
    );
  if (!anywhere) {
    const before = (s: Section) =>
      page.sections.slice(0, page.sections.indexOf(s)).filter((x) => !isMoving(x.id)).length;
    return devices.every((d) => moving.every((s) => fits(d, before(s!), s)));
  }
  return [...others.keys(), others.length].some((at) =>
    devices.every((d) => moving.every((s) => fits(d, at, s))),
  );
}

// ---- 新しい文言 ----

/**
 * 新しい文言の検査：項目が 1 つのパスに決まり、文言の区切りがはっきりしているもの（かっこの中、または文言らしい
 * かっこのない値。「something warmer」「もっと柔らかい表現」「English」「20文字以内」のような説明は文言として
 * 扱わない）。サイトの文章の言語に合わない文字（日本語の版に韓国語の文言など）は、訳す依頼のこともあるので検査しない
 */
function literalChecks(
  literals: Literal[],
  permit: string[],
  locale: Loc,
  doc: SiteDocument,
  /** Leaves that are added: quoted wording for them is exact, as for every new element. It can't be a request to translate */
  fresh: Set<string> = new Set(),
): LiteralCheck[] | Asked {
  const out: LiteralCheck[] = [];
  const byField = new Map<FieldKind, Literal[]>();
  for (const l of literals) if (l.field) byField.set(l.field, [...(byField.get(l.field) ?? []), l]);
  for (const [field, all] of byField) {
    // 同じ項目に同じ文言を 2 回書いたものは 1 つ
    const ls = all.filter(
      (l, i) =>
        all.findIndex((x) => x.values.map(norm).join('\n') === l.values.map(norm).join('\n')) === i,
    );
    if (ls.length !== 1) {
      // 1 つの節で、同じ項目に違う新しい文言（「見出しを「A」か「B」に」）：どれも検査しないまま変えさせず、確かめる
      // （文言の決まりを黙って落とさない。P1-A-004 の 9 回目）。変えるパスがなければ、従来どおり（ほかの決まりで止める）
      if (permit.some((p) => fieldsOfPath(p).includes(field) && isLeafText(p, field)))
        return {
          reason: 'literal_conflict',
          question: literalConflictQuestion(ls.map((l) => l.values[0]!)),
        };
      continue;
    }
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
    const isNew = l.quoted && paths.every((p) => fresh.has(p));
    if (!isNew && !l.values.every((v) => fitsLocale(v, locale))) continue;
    if (!l.quoted && !looksLikeWording(l)) continue;
    // 今の文言を指すかっこ（置き換えの形でなく、節に作り変える言葉があり、値が今の文言と同じ）：「ボタンの文言「資料を
    // 請求」を短くして」は今の文言を示しているので、新しい文言として検査しない（今の値に「変える」依頼は変更にならない）。
    // 置き換えの形・作り変える言葉のない節・今と違う値は、新しい文言のまま（違う値を成功にしない）
    if (
      currentReference(l) &&
      paths.some((p) => l.values.some((v) => quoted(v) === quoted(valueAt(doc, p))))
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

/**
 * One word can be a language, a font or a style as well ("English", "Helvetica", シンプル, 영어). In Japanese a word that follows a particle
 * or an ending begins another one (新しい光)
 */
const isPhrase = (v: string): boolean => /\S\s+\S|[ぁ-ん][^ぁ-ん\s]/.test(v);
/** What a text is to be like: its language, its length, its form, its tone, or only what kind of text it is ("短い一言") */
const DESCRIPTION = new RegExp(
  [
    '^(?:Something|Anything|More|Less|A|An|The\\s+same|Shorter|Longer|Better)\\b',
    '\\b(?:English|Japanese|Korean|Chinese|French|German|Spanish|Italian|Portuguese|Russian|Arabic|Thai|Vietnamese|case|caps|style|tone)$',
    '\\b(?:\\d+|one|two|three|four|five)\\s+(?:characters?|letters?|words?|lines?|sentences?|paragraphs?)\\b',
    '^(?:もっと|より|少し|もう少し|ちょっと|やや|더|좀|조금|약간)',
    '(?:\\d+|[一二三四五六七八九十])\\s*(?:文字|字|行|単語|語|文|段落)',
    '(?:表現|感じ|雰囲気|内容|もの|文章|言葉|言い方|言い回し|印象|め|風|調|的|同じ|同様|よう|みたい)$',
    '(?:(?<!物)語|文|字|体|形|形式|書き|長さ|大きさ|トーン|コピー|フレーズ|一言|ひとこと|メッセージ|問いかけ|説明|名前|タイトル)$',
    '(?:\\d+|한|두|세|네|다섯)\\s*(?:자|글자|단어|줄|문장|문단)(?=\\s|$)',
    '(?:느낌|분위기|표현|내용|문장|스타일|처럼|같이|(?:영|한국|일본|중국|프랑스|독일|스페인)어)$',
    '(?:형식|형태|말투|톤|길이|크기|문구|카피|한마디|메시지|설명|이름|제목)$',
  ].join('|'),
  'i',
);
/**
 * An unquoted value is the new wording only when nothing makes it doubtful: a missing check lets a right output through, but a description
 * that is taken for the wording replaces the text by it. The longest candidate stands first
 */
function looksLikeWording(l: Literal): boolean {
  const said = l.values.map((v) => v.trim());
  return (
    (!!l.named || isPhrase(said[0]!)) &&
    said.every((t) => !DESCRIPTION.test(t) && (!/^[\x20-\x7e]+$/.test(t) || /^[A-Z0-9]/.test(t)))
  );
}

// ---- 守る値 ----

/** The part of a 3D scene that a path is in: a model, an object, a step, a point, or else the scene itself */
const partOfScene = (path: string) =>
  /^pages\[[^\]]+\]\.scene(?:\.model|\.(?:objects|steps|hotspots)\[[^\]]+\])?(?=\.|$)/.exec(
    path,
  )?.[0];
/**
 * The fields that such a part brings along and takes away again: every scene has a color and a place, every step a caption. To
 * remove the scene is not to change a color. A picture is a thing of its own, like a picture in a section
 */
const COMES_ALONG: readonly FieldKind[] = ['theme', 'layout', 'body', 'ctaAction'];

/** Words for the wording as such. "The body text" and "the description" are one part of it */
const ANY_TEXT = /^(?:文章|テキスト|コピー|text|copy|텍스트|문구)$/i;

/**
 * 変えないように頼まれた項目・部品から、守る値（文書の具体的なパスと元の値）を決める。項目はサイト全体の同じ項目
 * すべて（どの部品の項目か決めない：多く守る向きにしか働かない）。文書に場所のない項目（価格）は unsupported
 */
function protectGuards(
  doc: SiteDocument,
  protect: FieldKind[],
  protectSections: string[],
  protectPages: string[] = [],
  said?: Pick<EditIntent, 'keepWords' | 'broad' | 'modify'>,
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
    if (!FIELD_PLACES[f].length) unsupported.push(f);
    for (const p of placesOf(doc, f)) add(p, f);
    for (const x of WORD_PLACES)
      if (x.field === f && said?.keepWords.some((w) => x.word.test(w)))
        for (const p of pathsAt(doc, x.places)) add(p, f);
    // "Change everything except the text": all the wording, also of the headings, the buttons and the items
    if (f === 'body' && said?.broad && said.keepWords.some((w) => ANY_TEXT.test(w)))
      for (const { key } of translatableFields(doc)) {
        const p = docPathOfKey(key, doc);
        if (p && !p.endsWith('.alt') && !fieldsOfPath(p).some((x) => said.modify.includes(x)))
          add(p, f);
      }
    if (f === 'layout')
      for (const page of doc.pages)
        order.push({ path: `pages[${page.id}].sections[]`, ids: page.sections.map((x) => x.id) });
  }
  if (unsupported.length) return { unsupported };
  for (const page of doc.pages)
    for (const section of page.sections)
      if (protectSections.includes(section.id))
        add(`pages[${page.id}].sections[${section.id}]`, 'section');
  // 変えないように頼まれたページ（「お問い合わせのページは変えないで」）：ページ全体の値
  for (const id of protectPages) add(`pages[${id}]`, 'section');
  const guards: Guard[] = [...paths].map(([path, field]) => ({
    path,
    field,
    value: stableJson(valueAt(doc, path)),
    ...(COMES_ALONG.includes(field as FieldKind) && partOfScene(path)
      ? { part: partOfScene(path) }
      : {}),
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

// ---- 明示した禁止・ページの名指し（P1-A-004 の 7 回目） ----

/** 明示した禁止を、顔ぶれ・並び・表示・新しく作らせない項目・消させない項目の決まりにする */
function prohibitRules(doc: SiteDocument, prohibit: Prohibition[]) {
  const membershipGuards: MembershipGuard[] = [];
  const order: OrderGuard[] = [];
  const visible = new Set<string>();
  const prohibitNew = new Set<FieldKind>();
  const prohibitRemoved = new Set<FieldKind>();
  for (const { target, ops } of prohibit) {
    const forbid = ops.filter((o): o is 'add' | 'remove' => o === 'add' || o === 'remove');
    if (target.k === 'field') {
      if (ops.includes('add')) prohibitNew.add(target.field);
      if (ops.includes('remove')) prohibitRemoved.add(target.field);
      continue;
    }
    if (target.k === 'pages') {
      if (forbid.length) membershipGuards.push({ path: 'pages[]', forbid });
      if (ops.includes('move')) order.push({ path: 'pages[]', ids: doc.pages.map((p) => p.id) });
      continue;
    }
    const types = target.k === 'type' ? [target.type as string] : null;
    for (const page of doc.pages) {
      if (forbid.length)
        membershipGuards.push({
          path: `pages[${page.id}].sections[]`,
          forbid,
          ...(types ? { types } : {}),
        });
      if (ops.includes('move') && (!types || page.sections.some((s) => types.includes(s.type))))
        order.push({ path: `pages[${page.id}].sections[]`, ids: page.sections.map((s) => s.id) });
      if (ops.includes('hide'))
        for (const s of page.sections)
          if (!types || types.includes(s.type)) visible.add(`pages[${page.id}].sections[${s.id}]`);
    }
  }
  return {
    membershipGuards,
    order,
    visible: [...visible],
    prohibitNew: [...prohibitNew],
    prohibitRemoved: [...prohibitRemoved],
  };
}

function pageRefQuestion(text: string, found: Page[]): Asked {
  return found.length
    ? {
        reason: 'page_ambiguous',
        question: {
          ja: `「${text}」に当たるページが複数あります（${found.map((p) => `「${p.title}」`).join('、')}）。ページを選んで、もう一度依頼してください。`,
          en: `More than one page matches "${text}" (${found.map((p) => `"${p.title}"`).join(', ')}). Select the page and ask again.`,
          ko: `"${text}"에 해당하는 페이지가 여러 개 있습니다(${found.map((p) => `"${p.title}"`).join(', ')}). 페이지를 선택하고 다시 요청해 주세요.`,
        },
      }
    : {
        reason: 'page_not_found',
        question: {
          ja: `依頼の「${text}」に当たるページが、このサイトにありません。ページを選ぶか、ページのタイトルを書いて、もう一度依頼してください。`,
          en: `No page on this site matches "${text}" in the request. Select the page or use its title, and ask again.`,
          ko: `요청의 "${text}"에 해당하는 페이지가 이 사이트에 없습니다. 페이지를 선택하거나 페이지 제목을 적어서 다시 요청해 주세요.`,
        },
      };
}

/**
 * 依頼の文で名指ししたページ（「トップのメインビジュアル」「the product page」）で、対象を決める（P1-A-004 の 7 回目）。
 * 対象の特定の推論（locate）の結果は候補で、許可ではない：名指ししたページの外を指していれば、名指ししたページに置き換える。
 * 名指しが 1 つのページに決まらなければ確かめる（別のページで代えない）。画面で選んだ範囲の外のページを名指ししたら、
 * どちらか確かめる
 */
export function resolvePageFocus(
  intent: EditIntent,
  input: {
    userScope: string[] | null | undefined;
    focus: string[] | null | undefined;
    doc: SiteDocument;
    responseLocale: Loc;
  },
): { focus: string[] | null | undefined } | { question: string; reason: string } {
  const loc = input.responseLocale;
  const refs = intent.pageRefs.filter((r) => r.role === 'locator');
  if (!refs.length) return { focus: input.focus };
  const explicit = new Set<string>();
  for (const r of refs) {
    const ps = pagesFor(r, input.doc);
    if (ps.length !== 1) {
      const q = pageRefQuestion(r.text, ps);
      return { reason: q.reason, question: q.question[loc] };
    }
    explicit.add(ps[0]!.id);
  }
  const bases = scopeBases(input.userScope, input.doc);
  if (bases) {
    const inScope = (id: string) =>
      bases.some((b) => b === `pages[${id}]` || b.startsWith(`pages[${id}].`));
    const outside = input.doc.pages.filter((p) => explicit.has(p.id) && !inScope(p.id));
    if (outside.length)
      return {
        reason: 'scope_conflict',
        question: {
          ja: `依頼の文では${outside.map((p) => `「${p.title}」`).join('、')}のページを名指ししていますが、画面で選んだ範囲はそのページの外です。どちらのページを変えますか？ ページを選び直すか、依頼の文を直して、もう一度依頼してください。`,
          en: `The request names the page ${outside.map((p) => `"${p.title}"`).join(', ')}, but the area selected on screen is on another page. Which page should change? Select that page or rephrase the request, and ask again.`,
          ko: `요청에서는 ${outside.map((p) => `"${p.title}"`).join(', ')} 페이지를 지정했지만 화면에서 선택한 범위는 다른 페이지입니다. 어느 페이지를 바꿀까요? 페이지를 다시 선택하거나 요청을 고쳐서 다시 요청해 주세요.`,
        }[loc],
      };
  }
  const pageOf = (ref: string): string | null => {
    const [k, id] = ref.split(':');
    if ((k === 'page' || k === 'scene') && id) return id;
    if (k === 'section' && id)
      return input.doc.pages.find((p) => p.sections.some((s) => s.id === id))?.id ?? null;
    return null;
  };
  const kept = (input.focus ?? []).filter((ref) => {
    const p = pageOf(ref);
    return p !== null && explicit.has(p);
  });
  // 名指ししたページは、推定が指していなくても落とさない（推定の結果は候補で、名指しを捨てる根拠にしない。P1-A-004 の
  // 8 回目：「トップの…と製品ページの…」で、推定がトップだけを指すと製品ページの変更がトップに移っていた）
  const covered = new Set(kept.map(pageOf));
  const missing = [...explicit].filter((id) => !covered.has(id)).map((id) => `page:${id}`);
  return { focus: [...kept, ...missing] };
}

/**
 * 画面で部品を選んだときの、依頼の文の部品の種類（P1-C-001）。選択が対象なので、対象を指す種類は外す（文の種類で、選んだ
 * 部品を否定しない）。これから足す部品の種類と、向きの読めない種類は残す：外すと、足す部品の種類の決まりが契約から落ちて
 * 違う種類の部品を足す出力や、選んだ部品の見出しを変える出力を通していた。節ごとの依頼は、節が種類を持つので全体からは外す
 */
export function typesUnderSelection(intent: EditIntent): SectionKind[] {
  if (intent.clauses.length || !intent.structure.includes('add')) return [];
  return intent.sectionTypes.filter(
    (t) => intent.createdTypes.includes(t) || intent.unresolvedSections.includes(t),
  );
}

/**
 * 画面で選んだ部品と、依頼の文で名指しした部品の種類が食い違うか（P1-A-004 の 7 回目）。選んだ部品の種類が名指しに
 * 含まれなければ、どちらを変えるか決まらないので確かめる（選択で文を黙って上書きしない・文で選択を広げない）
 */
export function selectionConflict(
  intent: EditIntent,
  scope: string[] | null | undefined,
  doc: SiteDocument,
  loc: Loc,
): { question: string; reason: string } | null {
  const ids = (scope ?? []).filter((r) => r.startsWith('section:')).map((r) => r.slice(8));
  // ページの追加は別の質問で確かめる
  if (!ids.length || intent.addPage) return null;
  // 足す部品の種類は、これから作る部品で、選択と比べる対象ではない。項目の足し先・変える部品の種類は比べる（P1-C-001：
  // 「特長に画像を足して」で、選んだメインビジュアルに足さない）。向きの読めない種類は、契約で確かめる
  const target = (c: EditIntent) => [
    ...c.sectionTypes.filter(
      (t) =>
        !(
          c.structure.includes('add') &&
          (c.createdTypes.includes(t) || c.unresolvedSections.includes(t))
        ),
    ),
    ...c.ownerTypes,
  ];
  const types = [
    ...new Set(intent.clauses.length ? intent.clauses.flatMap(target) : target(intent)),
  ];
  if (!types.length) return null;
  const chosen = doc.pages.flatMap((page) =>
    page.sections.filter((s) => ids.includes(s.id)).map((section) => ({ page, section })),
  );
  // An add clause with several owners ("Add an item to the features and the FAQ"): the selection must hold all of them, or a
  // part of the request would be dropped without a word (P1-C-001)
  const outside = (intent.clauses.length ? [] : intent.ownerTypes).filter(
    (t) => !chosen.some((c) => c.section.type === t),
  );
  if (
    !chosen.length ||
    (!outside.length && chosen.some((c) => types.includes(c.section.type as never)))
  )
    return null;
  const named = (l: Loc) =>
    types
      .map((t) => SECTION_WORDS.find(([k]) => k === t)?.[1][l] ?? t)
      .join(l === 'ja' ? '・' : ', ');
  const sel = (l: Loc) => compsLabel(chosen, l);
  return {
    reason: 'selection_conflict',
    question: {
      ja: `画面で選んだ部品（${sel('ja')}）と、依頼の文の部品（${named('ja')}）が違います。どちらを変えますか？ 部品を選び直すか、依頼の文を直して、もう一度依頼してください。`,
      en: `The section selected on screen (${sel('en')}) differs from the section named in the request (${named('en')}). Which should change? Select the section again or rephrase the request, and ask again.`,
      ko: `화면에서 선택한 섹션(${sel('ko')})과 요청의 섹션(${named('ko')})이 다릅니다. 어느 쪽을 바꿀까요? 섹션을 다시 선택하거나 요청을 고쳐서 다시 요청해 주세요.`,
    }[loc],
  };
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
  kind:
    | 'outside'
    | 'protected'
    | 'membership'
    | 'literal'
    | 'value'
    | 'position'
    | 'missing'
    | 'count';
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
  /** The part of the 3D scene that the path is in is new or gone as a whole */
  const cameOrWent = (p: string) => {
    const part = partOfScene(p);
    return !!part && (valueAt(before, part) === undefined || valueAt(after, part) === undefined);
  };
  for (const p of changed) {
    // 顔ぶれ・付け外しの決まりは、変えてよいパス（permit）より強い：決まりのあるパスは、permit が覆っていても決まりで
    // 確かめる（広い許可で、消すように頼まれた画像の差し替え・頼まれていない顔ぶれの変化を通さない。P1-A-004 の 9 回目）
    if (p.endsWith('[]')) {
      // Every rule of the list must hold. A contract has one rule per list (combineMembership); if two ever meet, neither may
      // hide the other (P1-C-006: a permitted move hid the duty to add)
      const rules = contract.membership.filter((m) => m.path === p);
      if (
        rules.length
          ? !rules.every((m) => membershipOk(m, before, after))
          : outsidePermit(contract, p)
      )
        issues.push({ path: p, kind: 'membership' });
    } else {
      // 付け外しの許可：消すだけ・足すだけ（残したボタンのリンク先の書き換えなどは外れ）
      const rule = contract.presence.find((r) => pathAllowed(p, [r.path]));
      if (rule ? !presenceOk(rule, before, after) : outsidePermit(contract, p))
        issues.push({ path: p, kind: 'outside' });
    }
    if (
      fieldsOfPath(p).some(
        (f) => contract.protect.includes(f) && !(COMES_ALONG.includes(f) && cameOrWent(p)),
      )
    )
      issues.push({ path: p, kind: 'protected' });
    else if (contract.protectSections.some((id) => p.includes(`.sections[${id}]`)))
      issues.push({ path: p, kind: 'protected' });
  }
  // A new object in the 3D scene brings no picture while the pictures are kept, like a picture on an object that is there
  if (contract.protect.includes('image'))
    for (const p of placesOf(after, 'image'))
      if (/\.scene\.objects\[/.test(p) && valueAt(after, p) !== undefined && cameOrWent(p))
        issues.push({ path: p, kind: 'protected' });
  // 変えないように頼まれた部品は消さない
  for (const id of contract.protectSections)
    if (!after.pages.some((pg) => pg.sections.some((s) => s.id === id)))
      issues.push({ path: `section:${id}`, kind: 'protected' });
  // 守る値：操作を当てた後の文書で、同じパスの値が元のままか（部品・ページの削除、親の置き換え、項目の付け外しで消えた・
  // 変わった値も見つける。変わった葉のパスの分類だけに頼らない。P1-A-004 の 5 回目）
  for (const g of contract.guards)
    if (stableJson(valueAt(after, g.path)) !== g.value && !(g.part && !valueAt(after, g.part)))
      issues.push({ path: g.path, kind: 'protected' });
  const table = (after as { translations?: Record<string, Record<string, unknown>> }).translations;
  for (const t of contract.translationGuards)
    if (stableJson(table?.[t.lang]?.[t.key]) !== t.value)
      issues.push({ path: `translations.${t.lang}.${t.key}`, kind: 'protected' });
  for (const o of contract.orderGuards) {
    const now = valueAt(after, o.path.slice(0, -2));
    const ids = Array.isArray(now) ? now.map((x) => String((x as { id?: unknown }).id)) : [];
    const same = (was: string[], is: string[]) =>
      is.filter((id) => was.includes(id)).join('\n') ===
      was.filter((id) => ids.includes(id)).join('\n');
    // The order on phones and on desktops has numbers of its own ("Don't move the sections")
    const page = /^pages\[([^\]]+)\]\.sections\[\]$/.exec(o.path)?.[1];
    const shown = (d: Device) =>
      !page || same(effectiveOrder(before, page, d), effectiveOrder(after, page, d));
    if (!same(o.ids, ids) || !BOTH_DEVICES.every(shown))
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
  // 値の決まり（操作の向き・決まった値。P1-A-004 の 7 回目）
  for (const v of contract.values)
    // ほかに入れてよいパスのある決まり（足すボタンのどれか 1 つのリンク先）は、下の「どこか 1 つ」で確かめる
    if (!v.others && !valueOk(v.expect, valueAt(before, v.path), valueAt(after, v.path)))
      issues.push({ path: v.path, kind: 'value' });
  // 頼まれた変更の実行（P1-A-004 の 8 回目）：出力が何かを変えたら、頼まれた値・表示・追加がすべてそうなっていること
  // （合成した依頼の一部の節だけを当てた出力を成功にしない。文言の決まりと同じ）。増減（速く・明るく）は、同じ依頼の
  // 増減の決まりのどれか 1 つが変わっていること
  if (changed.length) {
    // 増減は組ごと（1 つの増減の候補の葉の中だけ「どれか 1 つ」。別々に頼まれた増減・ページは、それぞれ満たす。9 回目）
    const trends = new Map<string, ValueRule[]>();
    for (const v of contract.values) {
      if (!v.required) continue;
      const now = valueAt(after, v.path);
      const anywhere = [now, ...(v.others ?? []).map((x) => valueAt(after, x))];
      if (v.expect.kind === 'gt' || v.expect.kind === 'lt') {
        const k = v.group ?? v.path;
        trends.set(k, [...(trends.get(k) ?? []), v]);
      } else if (
        v.expect.kind === 'equals' &&
        !anywhere.some((x) => matches(JSON.parse((v.expect as { value: string }).value), x))
      )
        issues.push({ path: v.path, kind: 'value' });
      else if (v.expect.kind === 'bool' && !!now !== v.expect.value)
        issues.push({ path: v.path, kind: 'value' });
    }
    for (const group of trends.values())
      if (
        !group.some(
          (v) =>
            stableJson(valueAt(before, v.path)) !== stableJson(valueAt(after, v.path)) &&
            valueOk(v.expect, valueAt(before, v.path), valueAt(after, v.path)),
        )
      )
        issues.push({ path: group[0]!.path, kind: 'value' });
    // 頼まれた付け外し（9 回目）：組ごとに、どれか 1 つがされていること（消す：値がない・空。足す：値がある）
    const presenceGroups = new Map<string, Presence[]>();
    for (const r of contract.presence) {
      const k = r.group ?? r.path;
      presenceGroups.set(k, [...(presenceGroups.get(k) ?? []), r]);
    }
    for (const group of presenceGroups.values()) {
      const done = new Set(group.filter((r) => presenceDone(r, after)).map((r) => r.path));
      const n = group[0]!.count ?? { min: 1, max: null };
      if (done.size < n.min) issues.push({ path: group[0]!.path, kind: 'missing' });
      // 頼まれた数より多く足した（P1-C-004：「ボタンを 1 つ追加」で主・副の両方を足す）
      if (n.max !== null && done.size > n.max)
        issues.push({ path: group.find((r) => done.has(r.path))!.path, kind: 'count' });
    }
    // 頼まれた削除（9 回目）：消すように頼まれた要素は、後の文書にない（消してよい許可と分ける）
    for (const m of contract.membership)
      for (const id of m.mustRemove ?? [])
        if (valueAt(after, `${m.path.slice(0, -2)}[${id}]`) !== undefined)
          issues.push({ path: `${m.path.slice(0, -2)}[${id}]`, kind: 'missing' });
    // The sections, pages and items to add: at least the requested number, whether or not the list changed. A changed list is no
    // proof that the requested element was added (P1-C-006)
    for (const m of contract.membership)
      if (m.mode === 'add' && m.create && !membershipOk(m, before, after))
        issues.push({ path: m.path, kind: 'membership' });
  }
  // 位置の決まり（基準の直後・直前・先頭・末尾か）。頼まれた位置は、並びを変えたときだけでなく、出力が何かを変えたら
  // 後の文書で確かめる（ほかの節の変更だけを当てて、移動をしない出力を成功にしない。もうその位置にあれば、動かさなくても
  // 満たす。P1-A-004 の 9 回目）
  for (const r of contract.positions) {
    const devs: Device[] = r.device ? [r.device] : BOTH_DEVICES;
    // 並びを書き換えたら（見た目の順が変わらない書き換え＝もう先頭にある部品を先頭へ、も含む）、位置の決まりを満たすか
    // 確かめる（P1-A-004 の 7 回目の行列：「CTA の下へ」の依頼で、先頭へ動かす書き換えを見た目の順が同じだからと通して
    // いた）
    const moved = devs.some(
      (d) =>
        effectiveOrder(before, r.page, d).join('\n') !==
          effectiveOrder(after, r.page, d).join('\n') ||
        orderData(before, r.page, d) !== orderData(after, r.page, d),
    );
    if ((moved || changed.length > 0) && !positionHolds(r, before, after))
      issues.push({ path: `pages[${r.page}].sections[]`, kind: 'position' });
  }
  // 明示した禁止：顔ぶれの追加・削除（種類を名指ししたときはその種類だけ）
  for (const g of contract.membershipGuards) {
    const arr = g.path.slice(0, -2);
    const ids = (d: SiteDocument) => {
      const v = valueAt(d, arr);
      return Array.isArray(v) ? v.map((x) => String((x as { id?: unknown }).id)) : [];
    };
    const kindOf = (d: SiteDocument, id: string) => {
      const x = valueAt(d, `${arr}[${id}]`) as { type?: string; kind?: string } | undefined;
      return x?.type ?? x?.kind ?? '';
    };
    const a = ids(before);
    const b = ids(after);
    const added = b.filter(
      (x) => !a.includes(x) && (!g.types || g.types.includes(kindOf(after, x))),
    );
    const removed = a.filter(
      (x) => !b.includes(x) && (!g.types || g.types.includes(kindOf(before, x))),
    );
    if (
      (g.forbid.includes('add') && added.length) ||
      (g.forbid.includes('remove') && removed.length)
    )
      issues.push({ path: g.path, kind: 'membership' });
  }
  // 新しく作らせない項目（足した部品の中の値も数える）・消させない項目
  for (const f of contract.prohibitNew) {
    const was = new Set(fieldInstances(before, f));
    for (const p of fieldInstances(after, f)) {
      // A new scene can't be without a color and a place
      const scene = /^pages\[[^\]]+\]\.scene/.exec(p)?.[0];
      const comes = (f === 'theme' || f === 'layout') && scene && !valueAt(before, scene);
      if (!was.has(p) && !comes) issues.push({ path: p, kind: 'protected' });
    }
  }
  for (const f of contract.prohibitRemoved) {
    const now = new Set(fieldInstances(after, f));
    for (const p of fieldInstances(before, f))
      if (!now.has(p) && !(COMES_ALONG.includes(f) && cameOrWent(p)))
        issues.push({ path: p, kind: 'protected' });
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
    // id の付いた一覧の顔ぶれの変化（空の一覧との間の変化を含む）は、顔ぶれのパスで読む
    if (idArray(vb) && idArray(va)) return [`${p}[]`];
    if (vb === undefined && isObj(va)) return leavesOf(va, p);
    if (va === undefined && isObj(vb)) return leavesOf(vb, p);
    return [p];
  });
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const idArray = (v: unknown): v is { id: string }[] =>
  Array.isArray(v) && v.every((x) => isObj(x) && typeof x.id === 'string');

/** 値の決まりに合うか（変わらなければ合う。present は、あった値が残ること） */
function valueOk(e: ValueExpect, was: unknown, now: unknown): boolean {
  const same = stableJson(was) === stableJson(now);
  switch (e.kind) {
    case 'present':
      return was === undefined || (now !== undefined && now !== null && now !== '');
    case 'bool':
      return !!was === !!now || !!now === e.value;
    case 'equals':
      return same || matches(JSON.parse(e.value) as unknown, now);
    case 'gt':
    case 'lt':
      return same || (typeof now === 'number' && (e.kind === 'gt' ? now > e.value : now < e.value));
  }
}

/** 決まった値と同じか（数は小さな誤差を許す。オブジェクトは決まったキーだけ比べる） */
function matches(want: unknown, got: unknown): boolean {
  if (typeof want === 'number' && typeof got === 'number') return Math.abs(want - got) < 1e-6;
  if (isObj(want)) return isObj(got) && Object.entries(want).every(([k, v]) => matches(v, got[k]));
  return stableJson(want) === stableJson(got);
}

/** 項目の値がある場所（文書全体の表記。一覧は項目ごと）。新しく作らせない・消させない項目の検査に使う */
function fieldInstances(doc: SiteDocument, f: FieldKind): string[] {
  return placesOf(doc, f).flatMap((p) => {
    const v = valueAt(doc, p);
    if (v === undefined || v === null || v === '') return [];
    if (idArray(v)) return v.map((x) => `${p}[${x.id}]`);
    return [p];
  });
}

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

/** 変えてよいパスの外か（範囲を狭めない契約では外はない） */
function outsidePermit(contract: EditContract, p: string): boolean {
  return contract.permit !== null && !pathAllowed(p, contract.permit);
}

/** 頼まれた付け外しがされたか（後の文書で：remove は値がない・空の文字、add は値がある） */
function presenceDone(rule: Presence, after: SiteDocument): boolean {
  const now = valueAt(after, rule.path);
  const absent = now === undefined || now === null || now === '';
  return rule.mode === 'remove' ? absent : !absent;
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
  const outside = issues
    .filter(
      (i) =>
        i.kind !== 'literal' &&
        i.kind !== 'value' &&
        i.kind !== 'position' &&
        i.kind !== 'missing' &&
        i.kind !== 'count',
    )
    .map((i) => shortPath(i.path));
  if (outside.length) {
    const where =
      contract.permit === null
        ? ''
        : allowed
          ? `変えてよいのは ${allowed}だけです。`
          : '既存の項目は変えないでください。';
    const member = contract.membership.length
      ? `追加・削除・並べ替えは ${contract.membership.map((m) => `${shortPath(m.path)}（${MODE_LABEL[m.mode]}${m.ids ? `：${m.mode === 'reorder' ? '動かせるのは ' : ''}${m.ids.join(', ')}${m.mode === 'reorder' ? '。ほかの部品の順は変えない' : ''}` : ''}${m.create ? `。${createText(m.create)}` : ''}）`).join('・')}だけです。`
      : '';
    const pres = contract.presence.length
      ? `付け外しは ${contract.presence.map((r) => `${shortPath(r.path)}（${r.mode === 'remove' ? '削除だけ。残すなら元のまま' : '追加だけ。今あるものは変えない'}）`).join('・')}だけです。`
      : '';
    const dev =
      contract.devices.length === 1
        ? `依頼は${contract.devices[0] === 'mobile' ? 'スマホ' : 'PC'}だけの変更です（もう一方の端末の表示・共通の並びは変えない）。`
        : '';
    const protectedHit = issues.filter((i) => i.kind === 'protected');
    const banned = [
      ...contract.membershipGuards.map(
        (g) =>
          `${shortPath(g.path)} の${g.forbid.map((x) => (x === 'add' ? '追加' : '削除')).join('・')}${g.types ? `（${g.types.join(', ')}）` : ''}`,
      ),
      ...contract.prohibitNew.map((f) => `新しい${labels([f], 'ja')}の追加`),
      ...contract.prohibitRemoved.map((f) => `${labels([f], 'ja')}の削除`),
    ];
    const bannedText = banned.length ? `依頼で禁止されているのは ${banned.join('・')} です。` : '';
    out.push(
      `${lead}${dev}${where}${member}${pres}${keep}${bannedText}${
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
  for (const i of issues.filter((x) => x.kind === 'value')) {
    const v = contract.values.find((x) => x.path === i.path);
    if (v)
      out.push(
        `${[i.path, ...(v.others ?? [])].map(shortPath).join(' か ')} は${expectText(v.expect)}にしてください（依頼の向き・値と違う変更はしない）`,
      );
  }
  for (const r of contract.positions)
    if (issues.some((i) => i.kind === 'position' && i.path === `pages[${r.page}].sections[]`))
      out.push(positionText(r));
  // 頼まれた付け外し・削除がされていない（9 回目）
  for (const i of issues.filter((x) => x.kind === 'missing')) {
    const r = contract.presence.find((x) => x.path === i.path);
    const alts = r?.group ? contract.presence.filter((x) => x.group === r.group) : [];
    out.push(
      r
        ? r.mode === 'remove'
          ? `依頼は ${shortPath(i.path)} の削除です。${shortPath(i.path)} を消してください（ほかの値に差し替えない）`
          : `依頼は ${alts.length > 1 ? alts.map((x) => shortPath(x.path)).join(' か ') : shortPath(i.path)} の追加${countText(r.count)}です。足してください`
        : `依頼は ${shortPath(i.path)} の削除です。その要素を消してください`,
    );
  }
  // 頼まれた数より多く足した（P1-C-004）
  for (const i of issues.filter((x) => x.kind === 'count')) {
    const r = contract.presence.find((x) => x.path === i.path);
    const alts = contract.presence.filter((x) => x.group && x.group === r?.group);
    out.push(
      `依頼は ${alts.map((x) => shortPath(x.path)).join(' か ')} の追加${countText(r?.count)}です。頼まれた数だけ足してください（残りは足さない）`,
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

/** 足す数の説明（モデル向け。1 つ以上なら空） */
export function countText(c: Range | undefined): string {
  if (!c || (c.min <= 1 && c.max === null)) return '';
  return c.max === c.min ? `（合わせて ${c.min} つだけ）` : `（合わせて ${c.min} つ以上）`;
}

const MODE_LABEL = { add: '追加だけ', remove: '削除だけ', reorder: '並べ替えだけ' } as const;

/** 値の決まりの説明（モデル向け。日本語） */
export function expectText(e: ValueExpect): string {
  switch (e.kind) {
    case 'present':
      return '残したまま（消さない・空にしない）';
    case 'bool':
      return e.value ? ' true（隠す）' : ' false（表示する）';
    case 'equals':
      return ` ${e.value}（この値ちょうど）`;
    case 'gt':
      return `今（${e.value}）より大きい値`;
    case 'lt':
      return `今（${e.value}）より小さい値`;
  }
}

/** 位置の決まりの説明（モデル向け。日本語） */
export function positionText(r: PositionRule): string {
  const who = r.ids ? r.ids.join(', ') : '追加する部品';
  const where =
    r.relation === 'first'
      ? '先頭'
      : r.relation === 'last'
        ? '末尾'
        : r.relation === 'nth'
          ? `上から ${r.nth} 番目`
          : `${r.ref} の${r.relation === 'after' ? '直後（すぐ下）' : '直前（すぐ上）'}`;
  const dev =
    r.device === 'mobile'
      ? 'スマホの並び（layout.mobile.order）で'
      : r.device === 'desktop'
        ? 'PC の並び（layout.desktop.order）で'
        : '共通の並びで';
  return `${who} を、${dev}${where}に置いてください（ほかの部品の相対の順は変えない）`;
}

/** 追加の決まりの説明（モデル向け。日本語） */
export function createText(c: CreateSpec | undefined): string {
  if (!c) return '';
  const range = (r: { min: number; max: number | null }) =>
    r.max === null ? `${r.min} 個以上` : r.min === r.max ? `${r.min} 個` : `${r.min}〜${r.max} 個`;
  return [
    c.byType && c.navTargets
      ? `行き先ごとに ${Object.entries(c.byType)
          .map(([t, r]) => `${t} への項目を${range(r)}`)
          .join('・')}`
      : c.byType
        ? `種類は ${Object.entries(c.byType)
            .map(([t, r]) => `${t === ANY_TYPE ? 'どの種類でも' : t} を${range(r)}`)
            .join('・')}${ANY_TYPE in c.byType ? '' : 'だけ'}`
        : '',
    c.count ? `足すのは${range(c.count)}` : '',
    c.appendOnly ? '末尾に足す' : '',
    c.at !== undefined ? `足す場所は一覧の上から ${c.at + 1} 番目` : '',
    c.nav ? '足したページごとにメニューの末尾に項目を 1 つ' : '',
    c.navForAdded ? '足すメニューの項目は足したページへのものだけ' : '',
    c.navTargets ? `足すメニューの項目の行き先は ${c.navTargets.join('・')} だけ` : '',
    c.texts?.length ? `足すものの文言に「${c.texts.join('」「')}」をそのまま入れる` : '',
    ...(c.fields ?? []).map((f) =>
      f.field === 'ctaAction'
        ? `足す部品のボタンのリンク先（action）は ${f.value}`
        : `足す部品の${familyLabel(f.field, 'ja')}は「${f.value}」（そのまま）`,
    ),
  ]
    .filter(Boolean)
    .join('。');
}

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
  if (rule.mode === 'add') {
    if (!(a.every((x) => b.includes(x)) && inOrder(a, b))) return false;
    return createOk(rule, a, b, before, after);
  }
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

/**
 * 追加の決まり（P1-A-004 の 7 回目）：足した要素の数・種類（部品の種類・ページの種類）、末尾だけ、足したページごとの
 * メニューの項目（ちょうど 1 つ）、足したメニューの項目は足したページへのものだけ
 */
function createOk(
  rule: Membership,
  a: string[],
  b: string[],
  before: SiteDocument,
  after: SiteDocument,
): boolean {
  const c = rule.create;
  if (!c) return true;
  const added = b.filter((x) => !a.includes(x));
  const within = (n: number, r?: { min: number; max: number | null }) =>
    !r || (n >= r.min && (r.max === null || n <= r.max));
  if (!within(added.length, c.count)) return false;
  if (c.byType) {
    const arr = rule.path.slice(0, -2);
    const counts: Record<string, number> = {};
    for (const id of added) {
      const x = valueAt(after, `${arr}[${id}]`) as
        | { type?: string; kind?: string; pageId?: string }
        | undefined;
      // メニューの項目の「種類」は行き先のページ（9 回目）
      const t = (rule.path === 'navigation.items[]' ? x?.pageId : (x?.type ?? x?.kind)) ?? '';
      counts[t] = (counts[t] ?? 0) + 1;
    }
    // 名指しした種類の枠と「どの種類でも」の枠（8 回目）：名指しした種類は下限を満たし、上限を超えた分と名指ししない種類は
    // 「どの種類でも」の枠に入る。その枠の数が、枠の範囲に収まる割り当てがあること（枠がなければ、名指しした種類だけ）
    const any = c.byType[ANY_TYPE];
    let wMin = 0;
    let wMax = 0;
    for (const [t, n] of Object.entries(counts)) {
      const r = t === ANY_TYPE ? undefined : c.byType[t];
      if (!r) {
        if (!any) return false;
        wMin += n;
        wMax += n;
        continue;
      }
      if (n < r.min) return false;
      const most = r.max === null ? n : Math.min(r.max, n);
      if (!any && most < n) return false;
      wMin += n - most;
      wMax += n - r.min;
    }
    for (const [t, r] of Object.entries(c.byType))
      if (t !== ANY_TYPE && !(t in counts) && r.min > 0) return false;
    if (any && (wMax < any.min || (any.max !== null && wMin > any.max))) return false;
  }
  if (c.appendOnly && b.slice(0, a.length).join('\n') !== a.join('\n')) return false;
  if (c.at !== undefined && !added.every((id, i) => b[c.at! + i] === id)) return false;
  const navBefore = new Set(before.navigation.items.map((n) => n.id));
  const newNav = after.navigation.items.filter((n) => !navBefore.has(n.id));
  const pagesBefore = new Set(before.pages.map((p) => p.id));
  const addedPages = after.pages.filter((p) => !pagesBefore.has(p.id)).map((p) => p.id);
  if (c.nav && !added.every((id) => newNav.filter((n) => n.pageId === id).length === 1))
    return false;
  if (c.navForAdded && !newNav.every((n) => addedPages.includes(n.pageId))) return false;
  if (c.navTargets && !newNav.every((n) => c.navTargets!.includes(n.pageId))) return false;
  if (c.texts) {
    const arr = rule.path.slice(0, -2);
    // ページはタイトル（ページの名前）で、ほかの要素は中の文言で確かめる
    const got = new Set(
      added
        .flatMap((id) => {
          const x = valueAt(after, `${arr}[${id}]`);
          return rule.path === 'pages[]'
            ? [(x as { title?: string } | undefined)?.title ?? '']
            : textsOf(x);
        })
        .map(norm),
    );
    if (!c.texts.every((t) => got.has(norm(t)))) return false;
  }
  // 足した要素の項目の文言（10 回目）：足した要素の中に、その項目の葉で、その文言のものがある（ほかの項目に置いた同じ文言・
  // 違う文言では満たさない）
  if (c.fields) {
    const arr = rule.path.slice(0, -2);
    const leaves = added.flatMap((id) =>
      elementLeaves(valueAt(after, `${arr}[${id}]`), `${arr}[${id}]`),
    );
    for (const f of c.fields)
      if (
        f.field === 'ctaAction'
          ? !added.some((id) =>
              CTA_KEYS.some(
                (k) => stableJson(valueAt(after, `${arr}[${id}].props.${k}.action`)) === f.value,
              ),
            )
          : !leaves.some(
              (p) => leafField(p) === f.field && norm(valueAt(after, p)) === norm(f.value),
            )
      )
        return false;
  }
  return true;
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

/** 足した要素の葉のパス（文書全体の表記。ID のある配列は `[id]`。ID のない配列は数えない） */
function elementLeaves(v: unknown, prefix: string, depth = 0): string[] {
  if (depth > 6) return [];
  if (Array.isArray(v))
    return v.flatMap((x) =>
      isObj(x) && typeof x.id === 'string' ? elementLeaves(x, `${prefix}[${x.id}]`, depth + 1) : [],
    );
  if (isObj(v))
    return Object.entries(v).flatMap(([k, x]) => elementLeaves(x, `${prefix}.${k}`, depth + 1));
  return [prefix];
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

/** Names of the texts that are also understood in a request */
const TEXT_NAME = {
  heading: { ja: '見出し', en: 'heading', ko: '제목' },
  subheading: { ja: '説明文', en: 'subheading', ko: '부제목' },
  body: { ja: '本文', en: 'body', ko: '본문' },
  ctaLabel: { ja: 'ボタンの文言', en: 'button text', ko: '버튼 문구' },
};
/** "Make the body about "Since 1970"", 本文の結びを「…」にして: the words can be the whole new text, or say something of it */
function describedQuestion(d: EditIntent['described'][number]): Record<Loc, string> {
  const name = (l: Loc) => TEXT_NAME[d.field][l];
  return {
    ja: `「${d.said}」が${name('ja')}の新しい文言そのものなのか、${name('ja')}に表したいことや一部だけなのか、決まりません。文言そのものなら「${name('ja')}を「${d.said}」に変えて」と書いてください。そうでなければ、かっこを付けずに「${d.said}が伝わるように${name('ja')}を書き直して」のように書いて、もう一度依頼してください。`,
    en: `It isn't clear whether "${d.said}" is the whole new ${name('en')}, or only a part of it or what it should be like. If it is the whole text, write: Change the ${name('en')} to "${d.said}". If not, leave out the quotes and write, for example: Rewrite the ${name('en')} so that it is about ${d.said}. Then ask again.`,
    ko: `"${d.said}"이(가) ${name('ko')}의 새 문구 전체인지, 일부이거나 담고 싶은 내용인지 알 수 없습니다. 문구 전체라면 "${name('ko')}을(를) "${d.said}"(으)로 바꿔 주세요"라고 적어 주세요. 그렇지 않다면 따옴표 없이 "${d.said}이(가) 느껴지게 ${name('ko')}을(를) 다시 써 주세요"처럼 적어서 다시 요청해 주세요.`,
  };
}

/** The colors, fonts and spacing of the site change everywhere, so no section can be left out */
function themeLimitQuestion(kept: SectionKind[]): Record<Loc, string> {
  const where = (l: Loc) =>
    listed(
      kept.map((t) => sectionPhrase(t, l)),
      l,
    );
  return {
    ja: `AIでは、色・フォント・余白はサイト全体でまとめて変わるため、${where('ja')}だけを今のまま残すことはできません。その部品の色は、制作スタジオで部品を選び、設定の「背景と文字色」で決められます。サイト全体を変えてよいときは、部品の名前を書かずに、もう一度依頼してください。`,
    en: `The AI changes the colors, fonts and spacing of the whole site at once, so ${where('en')} can't be left out. To set the colors of that section, select it in the studio and use "Background and text color" in its settings. If the whole site may change, leave the name of the section out and ask again.`,
    ko: `AI는 색상·글꼴·여백을 사이트 전체에서 한꺼번에 바꾸므로 ${where('ko')}만 그대로 둘 수 없습니다. 그 섹션의 색은 제작 스튜디오에서 섹션을 선택한 뒤 설정의 "배경과 글자색"에서 정할 수 있습니다. 사이트 전체를 바꿔도 되면 섹션 이름을 빼고 다시 요청해 주세요.`,
  };
}

/** "except the opening hours", "Do not delete anything": the words, and wordings that can be checked */
function limitQuestion(said: string[]): Record<Loc, string> {
  const list = (l: Loc) =>
    listed(
      [...new Set(said)].map((x) => inQuotes(x, l)),
      l,
    );
  return {
    ja: `依頼の${list('ja')}がサイトのどこを指すか決められないため、守られたことを確かめられません。残すものを、部品（特長・よくある質問など）、項目（見出し・ボタン・画像など）、今の文言、または「部品は削除しないで」のように書いて、もう一度依頼してください。`,
    en: `It isn't clear which part of the site ${list('en')} refers to, so nothing can check that it stays. Name what must stay as a section (features, FAQ, …), a field (heading, button, image, …) or by its current wording, or write, for example, "Don't remove any sections", and ask again.`,
    ko: `요청의 ${list('ko')}이(가) 사이트의 어디를 가리키는지 정할 수 없어 지켜졌는지 확인할 수 없습니다. 그대로 둘 것을 섹션(특징, 자주 묻는 질문 등), 항목(제목, 버튼, 이미지 등), 현재 문구로 적거나 "섹션은 삭제하지 마세요"처럼 적어서 다시 요청해 주세요.`,
  };
}

/** "the last question", 誤字: the words, the items that can be named, and the wording for the whole section */
function partQuestion(said: string, intent: EditIntent, input: ContractInput): Record<Loc, string> {
  const selected = input.userScope?.some((r) => r.startsWith('section:'));
  const [type = null] = selected ? [] : intent.sectionTypes;
  const comps = focusComponents(input.userScope ?? input.focus, input.doc).filter(
    (c) => selected || c.section.type === type,
  );
  const comp = comps.length === 1 ? comps[0]! : null;
  const items = (comp?.section.props as { items?: Record<string, unknown>[] } | undefined)?.items;
  const names = (items ?? []).slice(0, 8).flatMap((m) => memberTexts(m).slice(0, 1));
  const list = (l: Loc) =>
    listed(
      names.map((x) => inQuotes(x, l)),
      l,
    );
  const name = (l: Loc) => sectionPhrase(type, l);
  const op =
    (['remove', 'move', 'hide'] as const).find((k) => intent.structure.includes(k)) ?? 'remove';
  const verb = {
    remove: { ja: 'を削除して', en: 'Remove ', ko: '을(를) 삭제해 주세요', at: '' },
    move: {
      ja: 'を一番上に移動して',
      en: 'Move ',
      ko: '을(를) 맨 위로 옮겨 주세요',
      at: ' to the top',
    },
    hide: { ja: 'を隠して', en: 'Hide ', ko: '을(를) 숨겨 주세요', at: '' },
  }[op];
  const first = names[0];
  /** An item can be named and removed or moved. It can't be hidden by itself */
  const one: Record<Loc, string> =
    first && op !== 'hide'
      ? {
          ja: `1つの項目だけなら、今の名前で書いてください（例：${name('ja')}の項目「${first}」${verb.ja}）。項目は${list('ja')}です。`,
          en: `For one item, use its current name (${list('en')}). For example: ${verb.en}the item "${first}" ${op === 'move' ? 'in' : 'from'} ${name('en')}${verb.at}. `,
          ko: `항목 하나라면 현재 이름으로 적어 주세요(예: ${name('ko')}의 "${first}" 항목${verb.ko}). 항목은 ${list('ko')}입니다. `,
        }
      : first
        ? {
            ja: '項目を1つだけ隠すことはできません。',
            en: "One item can't be hidden by itself. ",
            ko: '항목 하나만 숨길 수는 없습니다. ',
          }
        : {
            ja: '文章の一部を直すなら「…を書き直して」のように書いてください。',
            en: 'To correct a part of the text, write "Rewrite …". ',
            ko: '글의 일부를 고치려면 "…을 고쳐 주세요"처럼 적어 주세요. ',
          };
  return {
    ja: `「${said}」がどれを指すのか、決まりません。${one.ja}部品ごとなら「${name('ja')}${verb.ja}」のように書いて、もう一度依頼してください。`,
    en: `It isn't clear what "${said}" refers to. ${one.en}For the whole section, write: ${verb.en}${name('en')}${verb.at}. Then ask again.`,
    ko: `"${said}"이(가) 무엇을 가리키는지 정할 수 없습니다. ${one.ko}섹션 전체라면 "${name('ko')}${verb.ko}"처럼 적어서 다시 요청해 주세요.`,
  };
}

/** "よくある質問をやめて", "Turn off the FAQ", "Ignore the heading": names the section or the text and the words, and the wordings that work */
function unreadClauseQuestion(c: UnreadClause): Record<Loc, string> {
  if (!c.type && !c.name && c.field) {
    const text = TEXT_NAME[c.field];
    const thing = c.field === 'ctaLabel' ? { ja: 'ボタン', en: 'button', ko: '버튼' } : text;
    return {
      ja: `「${c.said}」では、${thing.ja}をどうするのか、読み取れませんでした。文章を変えるなら「${text.ja}を書き直して」、消すなら「${thing.ja}を削除して」、そのままにするなら「${thing.ja}は変えないで」と書いて、もう一度依頼してください。`,
      en: `It isn't clear what "${c.said}" means for the ${thing.en}. To change its text, write "Rewrite the ${text.en}"; to delete it, "Remove the ${thing.en}"; to keep it as it is, "Don't change the ${thing.en}". Then ask again.`,
      ko: `"${c.said}"만으로는 ${thing.ko}을(를) 어떻게 할지 알 수 없습니다. 글을 바꾸려면 "${text.ko}을(를) 고쳐 주세요", 지우려면 "${thing.ko}을(를) 삭제해 주세요", 그대로 두려면 "${thing.ko}은(는) 바꾸지 마세요"라고 적어서 다시 요청해 주세요.`,
    };
  }
  const name = (l: Loc) =>
    c.type
      ? sectionPhrase(c.type, l)
      : { ja: `${c.name}の部品`, en: `the ${c.name} section`, ko: `${c.name} 섹션` }[l];
  return {
    ja: `「${c.said}」では、${name('ja')}をどうするのか、読み取れませんでした。文章を変えるなら「${name('ja')}を書き直して」、動かすなら「${name('ja')}を一番下に移動して」、隠すなら「${name('ja')}を隠して」、消すなら「${name('ja')}を削除して」、そのままにするなら「${name('ja')}は変えないで」と書いて、もう一度依頼してください。`,
    en: `It isn't clear what "${c.said}" means for ${name('en')}. To change its text, write "Rewrite ${name('en')}"; to move it, "Move ${name('en')} to the bottom"; to hide it, "Hide ${name('en')}"; to delete it, "Remove ${name('en')}"; to keep it as it is, "Don't change ${name('en')}". Then ask again.`,
    ko: `"${c.said}"만으로는 ${name('ko')}을(를) 어떻게 할지 알 수 없습니다. 글을 바꾸려면 "${name('ko')}을(를) 고쳐 주세요", 옮기려면 "${name('ko')}을(를) 맨 아래로 옮겨 주세요", 숨기려면 "${name('ko')}을(를) 숨겨 주세요", 지우려면 "${name('ko')}을(를) 삭제해 주세요", 그대로 두려면 "${name('ko')}은(는) 바꾸지 마세요"라고 적어서 다시 요청해 주세요.`,
  };
}

const compsLabel = (comps: Comp[], l: Loc) =>
  listed(
    comps.map((c) => sectionLabel(c.page, c.section, l)),
    l,
  );

function whichQuestion(fields: FieldKind[], cands: Comp[]): Record<Loc, string> {
  const list = (l: Loc) => compsLabel(cands.slice(0, 6), l);
  if (!fields.length)
    return {
      ja: `どの部品を変えますか？ 候補：${list('ja')}。部品を選んで、もう一度依頼してください。`,
      en: `Which section should change? Candidates: ${list('en')}. Select the section and ask again.`,
      ko: `어느 섹션을 바꿀까요? 후보: ${list('ko')}. 섹션을 선택하고 다시 요청해 주세요.`,
    };
  return {
    ja: `どの部品の${labels(fields, 'ja')}を変えますか？ 候補：${list('ja')}。部品を選んで、もう一度依頼してください。`,
    en: `Which section's ${labels(fields, 'en')} should change? Candidates: ${list('en')}. Select the section and ask again.`,
    ko: `어느 섹션의 ${labels(fields, 'ko')}을(를) 바꿀까요? 후보: ${list('ko')}. 섹션을 선택하고 다시 요청해 주세요.`,
  };
}

function whichButtonQuestion(s: Section): Record<Loc, string> {
  const props = s.props as Record<string, { label?: unknown } | undefined>;
  const list = (l: Loc) =>
    listed(
      CTA_KEYS.flatMap((k) => (props[k] ? [inQuotes(String(props[k].label), l)] : [])),
      l,
    );
  return {
    ja: `どのボタンを変えますか？ 候補：${list('ja')}。変えるボタンの今の文言を書いて、もう一度依頼してください。`,
    en: `Which button should change? Candidates: ${list('en')}. Include the current label of the button and ask again.`,
    ko: `어느 버튼을 바꿀까요? 후보: ${list('ko')}. 바꿀 버튼의 현재 문구를 적어서 다시 요청해 주세요.`,
  };
}

/** Where a request looked for a part: in the sections it names, or in its whole area */
const areaOf = (named: { list: Comp[]; narrowed: boolean }, focus: string[] | null | undefined) =>
  named.narrowed ? named.list.map((c) => `section:${c.section.id}`) : (focus ?? []);

function notFoundQuestion(
  fields: FieldKind[],
  area: string[],
  doc: SiteDocument,
): Record<Loc, string> {
  const f = fields.length ? fields : (['body'] as FieldKind[]);
  const where = (l: Loc) => areaLabel(area, doc, l);
  return {
    ja: `依頼の範囲（${where('ja')}）に${labels(f, 'ja')}が見つかりません。${labels(f, 'ja')}のある部品かページを選んで、もう一度依頼してください。`,
    en: `No ${labels(f, 'en').replace(/, ([^,]*)$/, ' or $1')} was found in the area of the request (${where('en')}). Select the section or page that has it and ask again.`,
    ko: `요청 범위(${where('ko')})에 ${labels(f, 'ko')}이(가) 없습니다. 해당 항목이 있는 섹션이나 페이지를 선택하고 다시 요청해 주세요.`,
  };
}

/** A section is named, but what is changed or added belongs to the page or the site ("お客様の声の背景色を…", "…にメニューを追加") */
function notInSectionQuestion(
  named: Comp[],
  intent: EditIntent,
  userScope: string[] | null | undefined,
): Record<Loc, string> {
  // A section that is only selected has no name in the request that could be left out
  const said = intent.changeText.toLowerCase();
  const selected = !!userScope?.length && !userScope.includes('site');
  const unnamed =
    !!userScope?.some((ref) => ref.startsWith('section:')) &&
    named.length > 0 &&
    !intent.references.length &&
    !named.some(
      (c) =>
        (headingOf(c) && said.includes(headingOf(c).toLowerCase())) ||
        SECTION_WORDS.find(([t]) => t === c.section.type)?.[2].test(said),
    );
  const everywhere: Record<Loc, string> = {
    ja: [!unnamed && '部品の名前を書かずに', selected && WHOLE_SITE.ja].filter(Boolean).join('、'),
    en: [!unnamed && 'leave the name of the section out', selected && WHOLE_SITE.en]
      .filter(Boolean)
      .join(', '),
    ko: [!unnamed && '섹션 이름을 빼고', selected && WHOLE_SITE.ko].filter(Boolean).join(' '),
  };
  const heads = named.map(headingOf).filter(Boolean);
  const where = (l: Loc) => {
    if (!heads.length)
      return intent.siteOwners.map((t) => sectionPhrase(t, l)).join(l === 'ja' ? '・' : ', ');
    return {
      ja: `${heads.map((h) => `「${h}」`).join('・')}の部品`,
      en: `the section ${heads.map((h) => `"${h}"`).join(', ')}`,
      ko: `${heads.map((h) => `"${h}"`).join(', ')} 섹션`,
    }[l];
  };
  const site = intent.modify.filter((f) => SITE_FIELDS.includes(f));
  const what = (l: Loc) => labels(site.length ? site : intent.modify, l) || STRUCTURE_LABEL[l];
  const adds = intent.structure.includes('add');
  // A section can have its own background, text color and spacing, but they are set by hand
  if (site.join() === 'theme')
    return {
      ja: `AIでは、色・フォント・余白はサイト全体でまとめて変わるため、${where('ja')}だけ${adds ? 'には追加できません' : 'は変えられません'}。部品だけを変えるときは、制作スタジオで部品を選び、設定の「背景と文字色」や「余白」で変えてください。サイト全体を変えるときは、${everywhere.ja}、もう一度依頼してください。`,
      en: `The AI changes the colors, fonts and spacing of the whole site at once, so they can't be ${adds ? `added to ${where('en')}` : `changed for ${where('en')}`} alone. To change only the section, select it in the studio and use "Background and text color" or "Spacing" in its settings. To change the whole site, ${everywhere.en}, and ask again.`,
      ko: `AI는 색상·글꼴·여백을 사이트 전체에서 한꺼번에 바꾸므로 ${where('ko')}${adds ? '에만 추가할 수 없습니다' : '만 따로 바꿀 수 없습니다'}. 섹션만 바꾸려면 제작 스튜디오에서 섹션을 선택한 뒤 설정의 "배경과 글자색"이나 "여백"에서 바꿔 주세요. 사이트 전체를 바꾸려면 ${everywhere.ko} 다시 요청해 주세요.`,
    };
  if (adds)
    return {
      ja: `${what('ja')}は、${where('ja')}には追加できません（ページかサイトの全体で決まります）。全体に追加するなら${everywhere.ja}、部品の中に追加するなら見出し・本文・項目などを書いて、もう一度依頼してください。`,
      en: `The ${what('en')} can't be added to ${where('en')} (set for the whole page or site). To add it there, ${everywhere.en}. To add something to the section, name one of its parts (heading, text, items, …). Then ask again.`,
      ko: `${what('ko')}은(는) ${where('ko')}에 추가할 수 없습니다(페이지나 사이트 전체에서 정해집니다). 전체에 추가하려면 ${everywhere.ko}, 섹션 안에 추가하려면 제목, 본문, 항목 등을 적어서 다시 요청해 주세요.`,
    };
  return {
    ja: `${what('ja')}は、${where('ja')}だけでは変えられません（ページかサイトの全体で決まります）。全体を変えるなら${everywhere.ja}、部品の中を変えるなら見出し・本文・項目などを書いて、もう一度依頼してください。`,
    en: `The ${what('en')} can't be changed for ${where('en')} alone (set for the whole page or site). To change it everywhere, ${everywhere.en}. To change the section, name one of its parts (heading, text, items, …). Then ask again.`,
    ko: `${what('ko')}은(는) ${where('ko')}만 따로 바꿀 수 없습니다(페이지나 사이트 전체에서 정해집니다). 전체를 바꾸려면 ${everywhere.ko}, 섹션 안을 바꾸려면 제목, 본문, 항목 등을 적어서 다시 요청해 주세요.`,
  };
}

function lookQuestion(
  fields: FieldKind[],
  userScope: string[] | null | undefined,
): Record<Loc, string> {
  const selected = !!userScope?.length && !userScope.includes('site');
  return {
    ja: `${labels(fields, 'ja')}でAIが変えられるのは、内容だけです。色や大きさは、制作スタジオで部品を選び、設定の「背景と文字色」や「見出しの大きさ」で変えてください。サイト全体の色やフォントを変えるときは、${selected ? `${WHOLE_SITE.ja}、` : ''}「サイトの色を青くして」のように書いて、もう一度依頼してください。`,
    en: `The AI can change only the content of the ${labels(fields, 'en')}. To change the color or the size, select the section in the studio and use "Background and text color" or "Heading size" in its settings. To change the colors or fonts of the whole site, ${selected ? `${WHOLE_SITE.en}, ` : ''}write, for example, "Change the site colors to blue", and ask again.`,
    ko: `${labels(fields, 'ko')}에서 AI가 바꿀 수 있는 것은 내용뿐입니다. 색이나 크기는 제작 스튜디오에서 섹션을 선택한 뒤 설정의 "배경과 글자색"이나 "제목 크기"에서 바꿔 주세요. 사이트 전체의 색이나 글꼴을 바꾸려면 ${selected ? `${WHOLE_SITE.ko} ` : ''}"사이트 색을 파란색으로 바꿔 주세요"처럼 적어서 다시 요청해 주세요.`,
  };
}

/** What a path is called in the studio. A path means nothing to the person who asks */
function pathWords(paths: string[], l: Loc): string {
  const words = paths.flatMap((path) => {
    const own = /^(?:pages\[[^\]]*\]\.(?:sections\[[^\]]+\]|scene)|theme)(?:\.(.*))?$/.exec(path);
    const key = own?.[1]?.replace(/\[[^\]]*\]/g, '') ?? '';
    if (own && /\.sections/.test(path) && (!key || key === 'props'))
      return [{ ja: '部品の内容', en: 'content of the section', ko: '섹션 내용' }[l]];
    const word = key && pathLabelIn(key, l);
    if (word && word !== key.replace(/^props\./, '')) return [word];
    const fields = fieldsOfPath(path);
    return fields.length ? fields.map((f) => FIELD_LABEL[f][l]) : [STRUCTURE_LABEL[l]];
  });
  // Together the parts of the 3D are the 3D
  const scene = FIELD_LABEL.scene[l];
  return listed(words.includes(scene) ? [scene] : [...new Set(words)].slice(0, 4), l);
}

/** The whole site can be chosen for everything, the page for what is on it */
function outsideQuestion(paths: string[]): Record<Loc, string> {
  const site = paths.some((p) => !p.startsWith('pages['));
  return {
    ja: `依頼で変える箇所（${pathWords(paths, 'ja')}）は、選んだ範囲の外です。${site ? WHOLE_SITE.ja : 'AIの欄で対象をページか「サイト全体」にして'}、もう一度依頼してください。`,
    en: `What the request changes (${pathWords(paths, 'en')}) is outside the selected area. ${site ? WHOLE_SITE.en.replace(/^s/, 'S') : 'Set the target in the AI panel to the page or "Whole site"'} and ask again.`,
    ko: `요청으로 바꿀 부분(${pathWords(paths, 'ko')})이 선택한 범위 밖에 있습니다. ${site ? WHOLE_SITE.ko : 'AI 패널에서 대상을 페이지나 "사이트 전체"로 하고'} 다시 요청해 주세요.`,
  };
}

/** 名指しした部品の種類が選んだ範囲にない */
function missingSectionQuestion(
  types: string[],
  area: string[],
  doc: SiteDocument,
): Record<Loc, string> {
  const name = (l: Loc) =>
    listed(
      types.map((t) => sectionPhrase(t as SectionKind, l).replace(/^the /, '')),
      l,
    );
  const where = (l: Loc) => areaLabel(area, doc, l);
  return {
    ja: `依頼の範囲（${where('ja')}）に${name('ja')}がありません。${name('ja')}のあるページか部品を選んで、もう一度依頼してください。`,
    en: `No ${name('en')} was found in the area of the request (${where('en')}). Select the page or section that has it and ask again.`,
    ko: `요청 범위(${where('ko')})에 ${name('ko')}이(가) 없습니다. 해당 섹션이 있는 페이지나 섹션을 선택하고 다시 요청해 주세요.`,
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

function structureQuestion(kinds: Structure[]): Record<Loc, string> {
  const act = (l: Loc) => {
    const names = kinds.map((k) => OP_WORD[k][l]).join(l === 'ja' ? '・' : ', ');
    return names && (l === 'ja' ? `（${names}）` : ` (${names})`);
  };
  return {
    ja: `どの部品を対象にしますか${act('ja')}？ 部品を選ぶか、部品の名前を書いて、もう一度依頼してください。`,
    en: `Which section should this apply to${act('en')}? Select the section or name it, and ask again.`,
    ko: `어느 섹션을 대상으로 할까요${act('ko').trimStart()}? 섹션을 선택하거나 이름을 적어서 다시 요청해 주세요.`,
  };
}
