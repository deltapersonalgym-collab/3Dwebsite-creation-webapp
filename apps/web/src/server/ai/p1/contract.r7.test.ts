import { applyOps, deepEqual, EditOp, type SiteDocument } from '@mirai/site-schema';
import { appendFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import {
  contractProblems,
  contractViolations,
  OP_KINDS,
  OPERATION_INVENTORY,
  opClarifies,
  resolveEditContract,
  resolvePageFocus,
  type FamilyKey,
  type OpKind,
} from './contract';
import { FIELD_LABEL } from './edit-request';
import { editIntent } from './intent';

/**
 * P1-A-004（7 回目・追加の監査）：項目の種類 × 操作の種類の、境界のある受け入れの行列。
 *
 * 境界は、文書の型（document.ts）と操作（ops.ts の 17 種類）から決めた有限の一覧 OPERATION_INVENTORY
 * （16 の項目の種類＋ボタン・部品・ページ × 追加・書き換え・削除・移動・非表示・再表示）。一覧の組ごとに、
 * 「決まった契約で許す」か「推論の前に確かめる」かを決め、この試験はその両方を、操作を当てた後の文書で確かめる：
 *
 * - 確かめる組：契約を作らない（推論に進まない）。
 * - 許す組：この試験の中に契約のコードと別に書いた「許される変化」（オラクル）だけが違反なしで、ほかの変化
 *   （隣の項目・逆の向き・置き換えと削除・残す項目の書き換え・ほかの部品・ほかのページ・ほかの端末・追加の種類と数・
 *   メニューの位置）は、単独でも、許される変化と組にしても違反になる。
 *
 * 項目の今の状態（画像・3D・小見出しがある／ない、部品が隠れている／いない）を変えた文書でも確かめる。日本語・英語・
 * 韓国語の言い方で確かめる。依頼の文をすべて読み取ることは目的にしない（読めない限定した依頼は確かめる）。
 *
 * 開発用の固定のサイト（M04 の照明の会社）に CTA の部品を足した文書と、この試験のために作った文だけを使う（判定の集合の
 * 課題は使わない）
 */

type Loc = 'ja' | 'en' | 'ko';
const LANGS: Loc[] = ['ja', 'en', 'ko'];
const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';
const CONTACT = 'pg_cont000001';
const HERO = 'sec_hero000001';
const PHERO = 'sec_phero00001';
const FEAT = 'sec_feat000001';
const TEXT = 'sec_text000001';
const CTAS = 'sec_ctas000001';
const FORM = 'sec_form000001';
const ASSET_A = '11111111-1111-4111-8111-111111111111';
const ASSET_B = '22222222-2222-4222-8222-222222222222';

type Section = SiteDocument['pages'][number]['sections'][number];
const page = (d: SiteDocument, id: string) => d.pages.find((p) => p.id === id)!;
const sec = (d: SiteDocument, pid: string, sid: string) =>
  page(d, pid).sections.find((s) => s.id === sid)! as Section & { props: Record<string, unknown> };

/** CTA の部品を足した文書 */
function baseDoc(): SiteDocument {
  const doc = editFixtureDoc();
  page(doc, HOME).sections.push({
    id: CTAS,
    type: 'cta',
    props: {
      heading: 'まずはご相談ください',
      primary: { label: '相談する', action: { type: 'page', pageId: CONTACT } },
    },
  } as Section);
  return doc;
}

// ---- 文書の状態 ----
const STATES: Record<string, (d: SiteDocument) => void> = {
  base: () => {},
  heroMedia: (d) => {
    sec(d, HOME, HERO).props.media = { assetId: ASSET_A };
  },
  heroHiddenMobile: (d) => {
    sec(d, HOME, HERO).layout = { mobile: { hidden: true } };
  },
  featHidden: (d) => {
    sec(d, HOME, FEAT).layout = { mobile: { hidden: true }, desktop: { hidden: true } };
  },
  formHidden: (d) => {
    sec(d, CONTACT, FORM).layout = { mobile: { hidden: true }, desktop: { hidden: true } };
  },
  // 本文の部品の見出しは任意（型で省ける）
  textNoHeading: (d) => {
    delete sec(d, HOME, TEXT).props.heading;
  },
};

// ---- 候補の変化（操作）。状態に合わない（型に合わない）候補は当てられず、その行では数えない ----
const up = (pid: string, sid: string, props: Record<string, unknown>, unset: string[] = []) => ({
  op: 'update_section',
  pageId: pid,
  sectionId: sid,
  changes: Object.keys(props).length ? { props } : {},
  unset,
});
const lay = (sid: string, device: 'mobile' | 'desktop', l: unknown, pid = HOME) => ({
  op: 'set_section_layout',
  pageId: pid,
  sectionId: sid,
  device,
  layout: l,
});
const homeNav = (d: SiteDocument) => d.navigation.items;
const casePage = (id: string, slug: string) => ({
  id,
  slug,
  title: '施工事例',
  kind: 'case',
  sections: [
    {
      id: `sec_${id.slice(3, 7)}000009`,
      type: 'text',
      props: { heading: '施工事例', body: '店舗の照明の事例です。' },
    },
  ],
});
const featItems = (d: SiteDocument) =>
  sec(d, HOME, FEAT).props.items as { id: string; title: string; body: string }[];
const formFields = (d: SiteDocument) =>
  sec(d, CONTACT, FORM).props.fields as Record<string, unknown>[];

type Mut = (d: SiteDocument) => unknown[];
const MUTATIONS: Record<string, Mut> = {
  // メインビジュアル（トップ）
  hHeading: () => [up(HOME, HERO, { heading: 'New Light' })],
  hHeadingOther: () => [up(HOME, HERO, { heading: 'Another heading' })],
  hSub: () => [up(HOME, HERO, { subheading: 'Quiet light' })],
  hSubOther: () => [up(HOME, HERO, { subheading: 'Something else' })],
  hSubRemove: () => [up(HOME, HERO, {}, ['props.subheading'])],
  hCtaLabel: () => [
    up(HOME, HERO, {
      primaryCta: { label: 'Contact us', action: { type: 'page', pageId: CONTACT } },
    }),
  ],
  hCtaLabelOther: () => [
    up(HOME, HERO, {
      primaryCta: { label: 'Other label', action: { type: 'page', pageId: CONTACT } },
    }),
  ],
  hCtaPage: () => [
    up(HOME, HERO, { primaryCta: { label: '資料を請求', action: { type: 'page', pageId: PROD } } }),
  ],
  hCtaUrl: () => [
    up(HOME, HERO, {
      primaryCta: {
        label: '資料を請求',
        action: { type: 'url', href: 'https://example.com/contact' },
      },
    }),
  ],
  hCtaRemove: () => [up(HOME, HERO, {}, ['props.primaryCta'])],
  hCta2Add: () => [
    up(HOME, HERO, {
      secondaryCta: { label: '製品を見る', action: { type: 'page', pageId: PROD } },
    }),
  ],
  hCta2AddLabel: () => [
    up(HOME, HERO, {
      secondaryCta: { label: 'Contact us', action: { type: 'page', pageId: PROD } },
    }),
  ],
  hMediaAdd: () => [up(HOME, HERO, { media: { assetId: ASSET_A } })],
  hMediaReplace: () => [up(HOME, HERO, { media: { assetId: ASSET_B } })],
  hMediaRemove: () => [up(HOME, HERO, {}, ['props.media'])],
  // 製品のページのメインビジュアル（ほかのページの同じ種類の部品）
  pHeading: () => [up(PROD, PHERO, { heading: 'New Light' })],
  pSubAdd: () => [up(PROD, PHERO, { subheading: 'Quiet light' })],
  // 特長の項目（一覧）
  fItemEdit: (d) => [
    up(HOME, FEAT, {
      items: featItems(d).map((x, i) => (i === 0 ? { ...x, title: '無段階調光' } : x)),
    }),
  ],
  fItemAdd: (d) => [
    up(HOME, FEAT, {
      items: [
        ...featItems(d),
        { id: 'itm_feat000003', title: '長寿命', body: '4万時間使えます。' },
      ],
    }),
  ],
  fItemAddW: (d) => [
    up(HOME, FEAT, {
      items: [...featItems(d), { id: 'itm_feat000003', title: 'Warranty', body: '5 years.' }],
    }),
  ],
  fItemAddEdit: (d) => [
    up(HOME, FEAT, {
      items: [
        ...featItems(d).map((x, i) => (i === 0 ? { ...x, title: '無段階調光' } : x)),
        { id: 'itm_feat000003', title: '長寿命', body: '4万時間使えます。' },
      ],
    }),
  ],
  fItemAddTwo: (d) => [
    up(HOME, FEAT, {
      items: [
        ...featItems(d),
        { id: 'itm_feat000003', title: '長寿命', body: '4万時間使えます。' },
        { id: 'itm_feat000004', title: '省エネ', body: '消費電力を抑えます。' },
      ],
    }),
  ],
  fItemRemove2: (d) => [up(HOME, FEAT, { items: featItems(d).slice(0, 1) })],
  fItemRemove1: (d) => [up(HOME, FEAT, { items: featItems(d).slice(1) })],
  fItemReorder: (d) => [up(HOME, FEAT, { items: [...featItems(d)].reverse() })],
  fHeading: () => [up(HOME, FEAT, { heading: '選ばれる理由' })],
  // 本文の部品
  tBody: () => [up(HOME, TEXT, { body: 'We design and install lighting.' })],
  tBodyOther: () => [up(HOME, TEXT, { body: 'Different body.' })],
  tBodyBlank: () => [up(HOME, TEXT, { body: '' })],
  tHeading: () => [up(HOME, TEXT, { heading: 'About us' })],
  tHeadingAdd: () => [up(HOME, TEXT, { heading: 'Our story' })],
  tHeadingRemove: () => [up(HOME, TEXT, {}, ['props.heading'])],
  // 並び・表示
  heroMobTop: () => [lay(HERO, 'mobile', { order: -9 })],
  heroMobBottom: () => [lay(HERO, 'mobile', { order: 9 })],
  heroMobHide: () => [lay(HERO, 'mobile', { hidden: true })],
  heroMobShow: () => [lay(HERO, 'mobile', { hidden: false })],
  heroDeskHide: () => [lay(HERO, 'desktop', { hidden: true })],
  heroDeskOrder: () => [lay(HERO, 'desktop', { order: 9 })],
  featMobTop: () => [lay(FEAT, 'mobile', { order: -9 })],
  featMobHide: () => [lay(FEAT, 'mobile', { hidden: true })],
  featDeskHide: () => [lay(FEAT, 'desktop', { hidden: true })],
  featMobShow: () => [lay(FEAT, 'mobile', { hidden: false })],
  featDeskShow: () => [lay(FEAT, 'desktop', { hidden: false })],
  featDeskOrder: () => [lay(FEAT, 'desktop', { order: 9 })],
  // 部品の移動（index：hero 0, features 1, text 2, cta 3）
  heroAfterCta: () => [{ op: 'move_section', pageId: HOME, sectionId: HERO, toIndex: 3 }],
  heroAfterText: () => [{ op: 'move_section', pageId: HOME, sectionId: HERO, toIndex: 2 }],
  featAfterText: () => [{ op: 'move_section', pageId: HOME, sectionId: FEAT, toIndex: 2 }],
  ctaToSecond: () => [{ op: 'move_section', pageId: HOME, sectionId: CTAS, toIndex: 1 }],
  // 部品の追加・削除
  addFaq: () => [
    {
      op: 'add_section',
      pageId: HOME,
      section: { id: 'sec_faqs000001', type: 'faq', props: { items: [] } },
    },
  ],
  addText: () => [
    {
      op: 'add_section',
      pageId: HOME,
      section: { id: 'sec_text000009', type: 'text', props: { body: '追加の本文' } },
    },
  ],
  addFaqTwo: () => [
    {
      op: 'add_section',
      pageId: HOME,
      section: { id: 'sec_faqs000001', type: 'faq', props: { items: [] } },
    },
    {
      op: 'add_section',
      pageId: HOME,
      section: { id: 'sec_faqs000002', type: 'faq', props: { items: [] } },
    },
  ],
  addHeadingText: () => [
    {
      op: 'add_section',
      pageId: HOME,
      section: {
        id: 'sec_text000009',
        type: 'text',
        props: { heading: '新しい見出し', body: '追加の本文' },
      },
    },
  ],
  removeText: () => [{ op: 'remove_section', pageId: HOME, sectionId: TEXT }],
  removeFeat: () => [{ op: 'remove_section', pageId: HOME, sectionId: FEAT }],
  removeHero: () => [{ op: 'remove_section', pageId: HOME, sectionId: HERO }],
  // ページ
  addCaseNav: (d) => [
    { op: 'add_page', page: casePage('pg_case000001', 'cases') },
    {
      op: 'set_navigation',
      items: [...homeNav(d), { id: 'nav_case000001', label: '施工事例', pageId: 'pg_case000001' }],
    },
  ],
  addCaseNavOther: (d) => [
    // 名前（タイトル）だけが違うページ（中の見出しは「施工事例」のまま）
    { op: 'add_page', page: { ...casePage('pg_case000001', 'cases'), title: '事例紹介' } },
    {
      op: 'set_navigation',
      items: [...homeNav(d), { id: 'nav_case000001', label: '事例紹介', pageId: 'pg_case000001' }],
    },
  ],
  addCaseNoNav: () => [{ op: 'add_page', page: casePage('pg_case000001', 'cases') }],
  addCaseNavFirst: (d) => [
    { op: 'add_page', page: casePage('pg_case000001', 'cases') },
    {
      op: 'set_navigation',
      items: [{ id: 'nav_case000001', label: '施工事例', pageId: 'pg_case000001' }, ...homeNav(d)],
    },
  ],
  addTwoPages: (d) => [
    { op: 'add_page', page: casePage('pg_case000001', 'cases') },
    {
      op: 'add_page',
      page: { ...casePage('pg_abut000001', 'about'), kind: 'about', title: '会社案内' },
    },
    {
      op: 'set_navigation',
      items: [
        ...homeNav(d),
        { id: 'nav_case000001', label: '施工事例', pageId: 'pg_case000001' },
        { id: 'nav_abut000001', label: '会社案内', pageId: 'pg_abut000001' },
      ],
    },
  ],
  removeProdPage: () => [{ op: 'remove_page', pageId: PROD }],
  moveProdPage: () => [{ op: 'move_page', pageId: PROD, toIndex: 2 }],
  prodTitle: (d) => [
    { op: 'update_page', pageId: PROD, changes: { title: 'Ring Light R1' }, unset: [] },
    {
      op: 'set_navigation',
      items: homeNav(d).map((n) => (n.pageId === PROD ? { ...n, label: 'Ring Light R1' } : n)),
    },
  ],
  prodTitleOther: () => [
    { op: 'update_page', pageId: PROD, changes: { title: 'Other' }, unset: [] },
  ],
  prodSlug: () => [
    { op: 'update_page', pageId: PROD, changes: { slug: 'ring-light-r1' }, unset: [] },
  ],
  prodSlugOther: () => [
    { op: 'update_page', pageId: PROD, changes: { slug: 'other-slug' }, unset: [] },
  ],
  prodSeo: () => [
    {
      op: 'update_page',
      pageId: PROD,
      changes: { seo: { description: 'Ring light for shops' } },
      unset: [],
    },
  ],
  homeSlug: () => [{ op: 'update_page', pageId: HOME, changes: { slug: 'top' }, unset: [] }],
  // 3D（製品のページ）
  scSpeed3: () => [
    { op: 'update_scene', pageId: PROD, changes: { motion: { rotateSpeed: 3 } }, unset: [] },
  ],
  scSpeed9: () => [
    { op: 'update_scene', pageId: PROD, changes: { motion: { rotateSpeed: 9 } }, unset: [] },
  ],
  scDistance: () => [
    { op: 'update_scene', pageId: PROD, changes: { camera: { distance: 2 } }, unset: [] },
  ],
  scLight: () => [
    { op: 'update_scene', pageId: PROD, changes: { lighting: { preset: 'warm' } }, unset: [] },
  ],
  scRemove: () => [{ op: 'set_scene', pageId: PROD, scene: null }],
  scAddContact: (d) => [
    { op: 'set_scene', pageId: CONTACT, scene: { ...page(d, PROD).scene!, id: 'scn_cont000001' } },
  ],
  homeScSpeed: () => [
    { op: 'update_scene', pageId: HOME, changes: { motion: { rotateSpeed: 3 } }, unset: [] },
  ],
  // テーマ
  thPrimary: () => [{ op: 'update_theme', changes: { colors: { primary: '#1d4ed8' } }, unset: [] }],
  thFont: () => [
    { op: 'update_theme', changes: { typography: { headingFont: 'mincho' } }, unset: [] },
  ],
  // フォーム（資料請求のページ）
  fmSuccess: () => [up(CONTACT, FORM, { successMessage: 'Thanks!' })],
  fmSubmit: () => [up(CONTACT, FORM, { submitLabel: 'Send now' })],
  fmFieldRemoveMail: (d) => [up(CONTACT, FORM, { fields: formFields(d).slice(0, 1) })],
  fmFieldRemoveName: (d) => [up(CONTACT, FORM, { fields: formFields(d).slice(1) })],
  fmFieldRemoveEdit: (d) => [
    up(CONTACT, FORM, { fields: [{ ...formFields(d)[0], label: 'Full name', required: false }] }),
  ],
  fmFieldAdd: (d) => [
    up(CONTACT, FORM, {
      fields: [
        ...formFields(d),
        { id: 'fld_tele000001', name: 'phone', label: '電話番号', type: 'tel', required: false },
      ],
    }),
  ],
  fmFieldAddEdit: (d) => [
    up(CONTACT, FORM, {
      fields: [
        { ...formFields(d)[0], label: 'Full name' },
        ...formFields(d).slice(1),
        { id: 'fld_tele000001', name: 'phone', label: '電話番号', type: 'tel', required: false },
      ],
    }),
  ],
  fmFieldReorder: (d) => [up(CONTACT, FORM, { fields: [...formFields(d)].reverse() })],
  fmFieldEdit: (d) => [
    up(CONTACT, FORM, {
      fields: formFields(d).map((f, i) => (i === 0 ? { ...f, label: 'Full name' } : f)),
    }),
  ],
  removeForm: () => [{ op: 'remove_section', pageId: CONTACT, sectionId: FORM }],
  formMobHide: () => [lay(FORM, 'mobile', { hidden: true }, CONTACT)],
  formMobShow: () => [lay(FORM, 'mobile', { hidden: false }, CONTACT)],
  formDeskShow: () => [lay(FORM, 'desktop', { hidden: false }, CONTACT)],
  // CTA の部品（トップ。本文がない）
  cBodyAdd: () => [up(HOME, CTAS, { body: 'Free consultation.' })],
  cHeading: () => [up(HOME, CTAS, { heading: 'Talk to us' })],
  cLabel: () => [
    up(HOME, CTAS, { primary: { label: 'Talk to us', action: { type: 'page', pageId: CONTACT } } }),
  ],
  // メニュー
  navRenameContact: (d) => [
    {
      op: 'set_navigation',
      items: homeNav(d).map((n) => (n.pageId === CONTACT ? { ...n, label: 'Request' } : n)),
    },
  ],
  navRenameProd: (d) => [
    {
      op: 'set_navigation',
      items: homeNav(d).map((n) => (n.pageId === PROD ? { ...n, label: 'Products' } : n)),
    },
  ],
  navRemoveContact: (d) => [
    { op: 'set_navigation', items: homeNav(d).filter((n) => n.pageId !== CONTACT) },
  ],
  navRemoveProd: (d) => [
    { op: 'set_navigation', items: homeNav(d).filter((n) => n.pageId !== PROD) },
  ],
  navContactFirst: (d) => [
    {
      op: 'set_navigation',
      items: [
        ...homeNav(d).filter((n) => n.pageId === CONTACT),
        ...homeNav(d).filter((n) => n.pageId !== CONTACT),
      ],
    },
  ],
  navAddProdEnd: (d) => [
    {
      op: 'set_navigation',
      items: [...homeNav(d), { id: 'nav_prod000009', label: '製品', pageId: PROD }],
    },
  ],
  navAddProdFirst: (d) => [
    {
      op: 'set_navigation',
      items: [{ id: 'nav_prod000009', label: '製品', pageId: PROD }, ...homeNav(d)],
    },
  ],
};

// ---- 行列の組（オラクル） ----

interface Cell {
  family: FamilyKey;
  op: OpKind;
  /** 組の中の場合の名前（状態・言い方の違い） */
  note: string;
  state?: keyof typeof STATES;
  /** 利用者の選んだ範囲（既定はトップのページ） */
  scope?: string[];
  /** 画面が渡す変えてよい項目（部品の AI。既定はなし） */
  allowedPaths?: string[];
  texts: Record<Loc, string[]>;
  /** 確かめる理由（| で複数）。あれば契約を作らない */
  ask?: string;
  /** 許される変化 */
  allowed?: string[];
  /** 組で初めて合う、許される変化（複合の依頼） */
  together?: string[][];
}

const T = (ja: string[], en: string[], ko: string[]) => ({ ja, en, ko });
const ONLY_HOME = [`page:${HOME}`];
const ONLY_PROD = [`page:${PROD}`];
const ONLY_CONTACT = [`page:${CONTACT}`];
/** 3D を選んだ部品の AI が渡す、変えてよい項目（studio/model.ts の allowedPathsFor と同じ） */
const SCENE_PART = [
  'motion',
  'lighting',
  'camera',
  'background',
  'mobile',
  'steps',
  'hotspots',
  'alt',
];

const CELLS: Cell[] = [
  // ---- 見出し ----
  {
    family: 'heading',
    op: 'update',
    note: 'メインビジュアルの見出し（文言を指定）',
    texts: T(
      ['メインビジュアルの見出しだけを「New Light」に変えて'],
      ['Change only the hero heading to "New Light"'],
      ['메인 비주얼의 제목만 "New Light"로 바꿔 주세요'],
    ),
    allowed: ['hHeading'],
  },
  {
    family: 'heading',
    op: 'add',
    note: '見出しはもうある',
    texts: T(
      ['メインビジュアルに見出しを追加して'],
      ['Add a heading to the hero'],
      ['메인 비주얼에 제목을 추가해 주세요'],
    ),
    ask: 'already_present',
  },
  {
    family: 'heading',
    op: 'add',
    note: '見出しのない本文の部品（本文の部品の見出しは任意）',
    state: 'textNoHeading',
    texts: T(
      ['本文の部品に見出し「Our story」を追加して'],
      ['Add the heading "Our story" to the text section'],
      ['본문 섹션에 제목 "Our story"를 추가해 주세요'],
    ),
    allowed: ['tHeadingAdd'],
  },
  {
    family: 'heading',
    op: 'remove',
    note: '本文の部品の見出し（任意）の削除（書き換えではない）',
    texts: T(
      ['本文の部品の見出しだけ削除して'],
      ['Remove only the text section heading'],
      ['본문 섹션의 제목만 삭제해 주세요'],
    ),
    allowed: ['tHeadingRemove'],
  },
  {
    family: 'heading',
    op: 'remove',
    note: 'メインビジュアルの見出しは必須',
    texts: T(
      ['メインビジュアルの見出しだけ削除して'],
      ['Remove only the hero heading'],
      ['메인 비주얼의 제목만 삭제해 주세요'],
    ),
    ask: 'field_required',
  },
  ...(['move', 'hide', 'show'] as const).map(
    (op): Cell => ({
      family: 'heading',
      op,
      note: '見出しだけの移動・表示は型で表せない',
      texts: {
        move: T(
          ['メインビジュアルの見出しだけ移動して'],
          ['Move only the hero heading'],
          ['메인 비주얼의 제목만 옮겨 주세요'],
        ),
        hide: T(
          ['メインビジュアルの見出しだけ非表示にして'],
          ['Hide only the hero heading'],
          ['메인 비주얼의 제목만 숨겨 주세요'],
        ),
        show: T(
          ['メインビジュアルの見出しだけ再表示して'],
          ['Show only the hero heading again'],
          ['메인 비주얼의 제목만 다시 표시해 주세요'],
        ),
      }[op],
      ask: 'op_unsupported',
    }),
  ),
  // ---- 小見出し ----
  {
    family: 'subheading',
    op: 'update',
    note: 'メインビジュアルの小見出し（文言を指定）',
    texts: T(
      ['メインビジュアルの小見出しだけを「Quiet light」に変えて'],
      ['Change only the hero subheading to "Quiet light"'],
      ['메인 비주얼의 부제목만 "Quiet light"로 바꿔 주세요'],
    ),
    allowed: ['hSub'],
  },
  {
    family: 'subheading',
    op: 'add',
    note: '小見出しのない部品（製品のページのメインビジュアル）',
    scope: ONLY_PROD,
    texts: T(
      ['メインビジュアルに小見出し「Quiet light」を追加して'],
      ['Add the subheading "Quiet light" to the hero'],
      ['메인 비주얼에 부제목 "Quiet light"를 추가해 주세요'],
    ),
    allowed: ['pSubAdd'],
  },
  {
    family: 'subheading',
    op: 'add',
    note: '小見出しはもうある',
    texts: T(
      ['メインビジュアルに小見出しを追加して'],
      ['Add a subheading to the hero'],
      ['메인 비주얼에 부제목을 추가해 주세요'],
    ),
    ask: 'already_present',
  },
  {
    family: 'subheading',
    op: 'remove',
    note: '小見出しの削除（書き換えではない）',
    texts: T(
      ['メインビジュアルの小見出しだけ削除して'],
      ['Remove only the hero subheading'],
      ['메인 비주얼의 부제목만 삭제해 주세요'],
    ),
    allowed: ['hSubRemove'],
  },
  {
    family: 'subheading',
    op: 'hide',
    note: '小見出しだけの非表示は型で表せない',
    texts: T(
      ['メインビジュアルの小見出しだけ非表示にして'],
      ['Hide only the hero subheading'],
      ['메인 비주얼의 부제목만 숨겨 주세요'],
    ),
    ask: 'op_unsupported',
  },
  // ---- 本文 ----
  {
    family: 'body',
    op: 'update',
    note: '本文の部品の本文（文言を指定）',
    texts: T(
      ['本文の部品の本文だけを「We design and install lighting.」に変えて'],
      ['Change only the text section body to "We design and install lighting."'],
      ['본문 섹션의 본문만 "We design and install lighting."로 바꿔 주세요'],
    ),
    allowed: ['tBody'],
  },
  {
    family: 'body',
    op: 'remove',
    note: '本文だけの削除は空にするだけ（部品ごとの削除で代えない。見出しは残す）',
    texts: T(
      ['本文の部品の本文だけ削除して'],
      ['Remove only the text section body'],
      ['본문 섹션의 본문만 삭제해 주세요'],
    ),
    allowed: ['tBodyBlank'],
  },
  {
    family: 'body',
    op: 'move',
    note: '本文だけの移動は型で表せない',
    texts: T(
      ['本文の部品の本文だけ移動して'],
      ['Move only the text section body'],
      ['본문 섹션의 본문만 옮겨 주세요'],
    ),
    ask: 'op_unsupported',
  },
  // ---- ボタンの文言・リンク先・ボタン ----
  {
    family: 'ctaLabel',
    op: 'update',
    note: 'ボタンの文言（文言を指定）',
    texts: T(
      ['メインビジュアルのボタンの文言だけを「Contact us」に変えて'],
      ['Change only the hero button label to "Contact us"'],
      ['메인 비주얼의 버튼 문구만 "Contact us"로 바꿔 주세요'],
    ),
    allowed: ['hCtaLabel'],
  },
  {
    family: 'ctaLabel',
    op: 'remove',
    note: 'ボタンには文言が要る',
    texts: T(
      ['メインビジュアルのボタンの文言だけ削除して'],
      ['Remove only the hero button label'],
      ['메인 비주얼의 버튼 문구만 삭제해 주세요'],
    ),
    ask: 'field_required',
  },
  {
    family: 'ctaLabel',
    op: 'hide',
    note: 'ボタンの文言だけの非表示は型で表せない',
    texts: T(
      ['メインビジュアルのボタンの文言だけ非表示にして'],
      ['Hide only the hero button label'],
      ['메인 비주얼의 버튼 문구만 숨겨 주세요'],
    ),
    ask: 'op_unsupported',
  },
  {
    family: 'ctaAction',
    op: 'update',
    note: 'リンク先を URL に（値を確かめる）',
    texts: T(
      ['メインビジュアルのボタンのリンク先だけを「https://example.com/contact」に変えて'],
      ['Change only the hero button link to "https://example.com/contact"'],
      ['메인 비주얼의 버튼 링크만 "https://example.com/contact"로 바꿔 주세요'],
    ),
    allowed: ['hCtaUrl'],
  },
  {
    family: 'ctaAction',
    op: 'update',
    note: 'リンク先を名前のページに（値を確かめる）',
    texts: T(
      ['メインビジュアルのボタンのリンク先だけを製品のページに変えて'],
      ['Change only the hero button link to the product page'],
      ['메인 비주얼의 버튼 링크만 제품 페이지로 바꿔 주세요'],
    ),
    allowed: ['hCtaPage'],
  },
  {
    family: 'ctaAction',
    op: 'remove',
    note: 'ボタンにはリンク先が要る',
    texts: T(
      ['メインビジュアルのボタンのリンク先だけ削除して'],
      ['Remove only the hero button link'],
      ['메인 비주얼의 버튼 링크만 삭제해 주세요'],
    ),
    ask: 'field_required',
  },
  {
    family: 'cta',
    op: 'add',
    note: '2 つ目のボタンの追加',
    texts: T(
      ['メインビジュアルにボタンを1つ追加して'],
      ['Add one more button to the hero'],
      ['메인 비주얼에 버튼을 하나 추가해 주세요'],
    ),
    allowed: ['hCta2Add', 'hCta2AddLabel'],
  },
  {
    family: 'cta',
    op: 'add',
    note: '文言を指定した 2 つ目のボタンの追加（違う文言のボタンは外れ）',
    texts: T(
      ['メインビジュアルに「Contact us」というボタンを1つ追加して'],
      ['Add one more button labeled "Contact us" to the hero'],
      ['메인 비주얼에 "Contact us" 버튼을 하나 추가해 주세요'],
    ),
    allowed: ['hCta2AddLabel'],
  },
  {
    family: 'cta',
    op: 'remove',
    note: 'ボタンそのものの削除（文言・リンク先の書き換えではない）',
    texts: T(
      ['メインビジュアルのボタンだけ削除して'],
      ['Remove only the hero button'],
      ['메인 비주얼의 버튼만 삭제해 주세요'],
    ),
    allowed: ['hCtaRemove'],
  },
  {
    family: 'cta',
    op: 'move',
    note: 'ボタンだけの移動は型で表せない',
    texts: T(
      ['メインビジュアルのボタンだけ移動して'],
      ['Move only the hero button'],
      ['메인 비주얼의 버튼만 옮겨 주세요'],
    ),
    ask: 'op_unsupported',
  },
  {
    family: 'cta',
    op: 'hide',
    note: 'ボタンだけの非表示は型で表せない',
    texts: T(
      ['メインビジュアルのボタンだけ非表示にして'],
      ['Hide only the hero button'],
      ['메인 비주얼의 버튼만 숨겨 주세요'],
    ),
    ask: 'op_unsupported',
  },
  // ---- 一覧の項目（特長） ----
  {
    family: 'items',
    op: 'update',
    note: '今ある項目の書き換え（顔ぶれは変えない）',
    texts: T(
      ['特長の項目だけを書き換えて'],
      ['Rewrite only the features items'],
      ['특징의 항목만 고쳐 써 주세요'],
    ),
    allowed: ['fItemEdit'],
  },
  {
    family: 'items',
    op: 'add',
    note: '1 つの追加（残す項目は変えない）',
    texts: T(
      ['特長に項目を1つ追加して'],
      ['Add one item to the features'],
      ['특징에 항목을 하나 추가해 주세요'],
    ),
    allowed: ['fItemAdd', 'fItemAddW'],
  },
  {
    family: 'items',
    op: 'add',
    note: '名指しした新しい項目（「Warranty」）の追加。違う項目を足すのは外れ',
    texts: T(
      ['特長に「Warranty」という項目を1つ追加して'],
      ['Add one feature item called "Warranty"'],
      ['특징에 "Warranty" 항목을 하나 추가해 주세요'],
    ),
    allowed: ['fItemAddW'],
  },
  {
    family: 'items',
    op: 'remove',
    note: '名指しした項目の削除',
    texts: T(
      ['特長の「調色」の項目だけ削除して'],
      ['Remove only the "調色" item from the features'],
      ['특징의 "調色" 항목만 삭제해 주세요'],
    ),
    allowed: ['fItemRemove2'],
  },
  {
    family: 'items',
    op: 'remove',
    note: 'どの項目か決まらない',
    texts: T(
      ['特長の項目だけ削除して'],
      ['Remove only the features items'],
      ['특징의 항목만 삭제해 주세요'],
    ),
    ask: 'member_unresolved',
  },
  {
    family: 'items',
    op: 'move',
    note: '項目の並べ替え（中身は変えない）',
    texts: T(
      ['特長の項目の順番だけ入れ替えて'],
      ['Reorder only the features items'],
      ['특징의 항목 순서만 바꿔 주세요'],
    ),
    allowed: ['fItemReorder'],
  },
  {
    family: 'items',
    op: 'hide',
    note: '項目だけの非表示は型で表せない',
    texts: T(
      ['特長の項目だけ非表示にして'],
      ['Hide only the features items'],
      ['특징의 항목만 숨겨 주세요'],
    ),
    ask: 'op_unsupported',
  },
  // ---- 画像 ----
  {
    family: 'image',
    op: 'update',
    note: '今ある画像の差し替え（削除ではない）',
    state: 'heroMedia',
    texts: T(
      ['メインビジュアルの画像だけ差し替えて'],
      ['Replace only the hero image'],
      ['메인 비주얼의 이미지만 교체해 주세요'],
    ),
    allowed: ['hMediaReplace'],
  },
  {
    family: 'image',
    op: 'update',
    note: '画像がない（差し替えられない）',
    texts: T(
      ['メインビジュアルの画像だけ差し替えて'],
      ['Replace only the hero image'],
      ['메인 비주얼의 이미지만 교체해 주세요'],
    ),
    ask: 'field_not_found',
  },
  {
    family: 'image',
    op: 'add',
    note: '画像のない所への追加（どの素材でもよい）',
    texts: T(
      ['メインビジュアルに画像を追加して'],
      ['Add an image to the hero'],
      ['메인 비주얼에 이미지를 추가해 주세요'],
    ),
    allowed: ['hMediaAdd', 'hMediaReplace'],
  },
  {
    family: 'image',
    op: 'add',
    note: '画像はもうある',
    state: 'heroMedia',
    texts: T(
      ['メインビジュアルに画像を追加して'],
      ['Add an image to the hero'],
      ['메인 비주얼에 이미지를 추가해 주세요'],
    ),
    ask: 'already_present',
  },
  {
    family: 'image',
    op: 'remove',
    note: '画像の削除（差し替えではない。監査 7 回目の指摘 1）',
    state: 'heroMedia',
    texts: T(
      ['メインビジュアルの画像だけ削除して'],
      ['Remove only the hero image'],
      ['히어로 이미지만 삭제해 주세요'],
    ),
    allowed: ['hMediaRemove'],
  },
  {
    family: 'image',
    op: 'remove',
    note: '画像はもうない',
    texts: T(
      ['メインビジュアルの画像だけ削除して'],
      ['Remove only the hero image'],
      ['히어로 이미지만 삭제해 주세요'],
    ),
    ask: 'already_absent',
  },
  {
    family: 'image',
    op: 'hide',
    note: '画像だけの非表示は型で表せない',
    state: 'heroMedia',
    texts: T(
      ['メインビジュアルの画像だけ非表示にして'],
      ['Hide only the hero image'],
      ['메인 비주얼의 이미지만 숨겨 주세요'],
    ),
    ask: 'op_unsupported',
  },
  // ---- 3D ----
  {
    family: 'scene',
    op: 'update',
    note: '回転の速さを決まった値に（監査の追加 E）',
    scope: ONLY_PROD,
    texts: T(
      ['3Dの回転の速さだけを3にして'],
      ['Change only the 3D rotation speed to 3'],
      ['3D 회전 속도만 3으로 바꿔 주세요'],
    ),
    allowed: ['scSpeed3'],
  },
  {
    family: 'scene',
    op: 'update',
    note: '回転を半分に（監査の追加 E）',
    scope: ONLY_PROD,
    texts: T(
      ['3Dの回転の速さだけを半分にして'],
      ['Halve only the 3D rotation speed'],
      ['3D 회전 속도만 절반으로 줄여 주세요'],
    ),
    allowed: ['scSpeed3'],
  },
  // 部品の AI の提案ボタン（3D を選んだときの「回転だけ半分に」「照明を暖かく」）と同じ形：述語のない依頼・画面の範囲
  // （scene:）と変えてよい項目（studio/model.ts の allowedPathsFor）。P1 の手順の画面の試験で見つけた回帰（F25）
  {
    family: 'scene',
    op: 'update',
    note: '部品の AI の提案：述語のない「回転だけ半分に」（F25）',
    scope: [`scene:${PROD}`],
    allowedPaths: SCENE_PART,
    texts: T(
      ['回転だけ半分に', '回転を半分に'],
      ['Only the rotation in half', 'Rotation speed in half'],
      ['회전만 절반으로', '회전을 절반으로'],
    ),
    allowed: ['scSpeed3'],
  },
  {
    family: 'scene',
    op: 'update',
    note: '部品の AI：述語のない決まった値（F25）',
    scope: [`scene:${PROD}`],
    allowedPaths: SCENE_PART,
    texts: T(
      ['回転の速さを3に', '回転の速さだけ3に。'],
      ['Rotation speed to 3'],
      ['회전 속도를 3으로'],
    ),
    allowed: ['scSpeed3'],
  },
  {
    family: 'scene',
    op: 'update',
    note: '部品の AI の提案：述語のない「照明を暖かく」（F25）',
    scope: [`scene:${PROD}`],
    allowedPaths: SCENE_PART,
    texts: T(
      ['照明を暖かく', '照明だけ暖かく'],
      ['Only make the lighting warmer'],
      ['조명을 따뜻하게', '조명만 따뜻하게'],
    ),
    allowed: ['scLight'],
  },
  {
    family: 'scene',
    op: 'update',
    note: '回転を遅く（向きを確かめる）',
    scope: ONLY_PROD,
    texts: T(
      ['3Dの回転だけをもっと遅くして'],
      ['Make only the 3D rotation slower'],
      ['3D 회전만 더 느리게 해 주세요'],
    ),
    allowed: ['scSpeed3'],
  },
  {
    family: 'scene',
    op: 'add',
    note: '3D のないページへの追加',
    scope: ONLY_CONTACT,
    texts: T(
      ['このページに3Dの演出を追加して'],
      ['Add a 3D scene to this page'],
      ['이 페이지에 3D 연출을 추가해 주세요'],
    ),
    allowed: ['scAddContact'],
  },
  {
    family: 'scene',
    op: 'add',
    note: '3D はもうある',
    scope: ONLY_PROD,
    texts: T(
      ['このページに3Dの演出を追加して'],
      ['Add a 3D scene to this page'],
      ['이 페이지에 3D 연출을 추가해 주세요'],
    ),
    ask: 'already_present',
  },
  {
    family: 'scene',
    op: 'remove',
    note: '3D の削除（カメラの書き換えではない。監査 7 回目の指摘 1）',
    scope: ONLY_PROD,
    texts: T(['3Dの演出だけ削除して'], ['Remove only the 3D scene'], ['3D 연출만 삭제해 주세요']),
    allowed: ['scRemove'],
  },
  {
    family: 'scene',
    op: 'hide',
    note: '3D だけの非表示は型で表せない',
    scope: ONLY_PROD,
    texts: T(['3Dの演出だけ非表示にして'], ['Hide only the 3D scene'], ['3D 연출만 숨겨 주세요']),
    ask: 'op_unsupported',
  },
  // ---- テーマ ----
  {
    family: 'theme',
    op: 'update',
    note: 'フォントだけ',
    scope: ['site'],
    texts: T(
      ['見出しのフォントだけ変えて'],
      ['Change only the heading font'],
      ['제목 글꼴만 바꿔 주세요'],
    ),
    allowed: ['thFont'],
  },
  {
    family: 'theme',
    op: 'remove',
    note: 'テーマの削除は型で表せない',
    scope: ['site'],
    texts: T(['配色を削除して'], ['Remove the color scheme'], ['색상을 삭제해 주세요']),
    ask: 'op_unsupported',
  },
  // ---- 並び・表示 ----
  {
    family: 'layout',
    op: 'hide',
    note: 'スマホで隠す（隠れていない）',
    texts: T(
      ['スマホでメインビジュアルだけ非表示にして'],
      ['Hide only the hero on mobile'],
      ['모바일에서 메인 비주얼만 숨겨 주세요'],
    ),
    allowed: ['heroMobHide'],
  },
  {
    family: 'layout',
    op: 'hide',
    note: 'もう隠れている（逆に戻させない。監査 7 回目の指摘 1）',
    state: 'heroHiddenMobile',
    texts: T(
      ['スマホでメインビジュアルだけ非表示にして'],
      ['Hide only the hero on mobile'],
      ['모바일에서 메인 비주얼만 숨겨 주세요'],
    ),
    ask: 'already_in_state',
  },
  {
    family: 'layout',
    op: 'show',
    note: 'スマホで隠れている部品の再表示',
    state: 'heroHiddenMobile',
    texts: T(
      ['スマホでメインビジュアルだけ再表示して'],
      ['Show only the hero again on mobile'],
      ['모바일에서 메인 비주얼만 다시 표시해 주세요'],
    ),
    allowed: ['heroMobShow'],
  },
  {
    family: 'layout',
    op: 'move',
    note: '基準の部品の下へ（基準の部品は変えない。監査 7 回目の指摘 2）',
    texts: T(
      ['メインビジュアルだけをCTAの部品の下に移動して'],
      ['Move only the hero below the CTA'],
      ['메인 비주얼만 CTA 섹션 아래로 옮겨 주세요'],
    ),
    allowed: ['heroAfterCta'],
    // 末尾へ動かしたうえで、端末の order でさらに末尾へ置くのも「CTA の下」（両方の端末で満たす）
    together: [
      ['heroAfterCta', 'heroMobBottom'],
      ['heroAfterCta', 'heroDeskOrder'],
    ],
  },
  {
    family: 'layout',
    op: 'move',
    note: '基準の部品の下へ（本文の部品）',
    texts: T(
      ['メインビジュアルだけを本文の部品の下に移動して'],
      ['Move only the hero below the text section'],
      ['메인 비주얼만 본문 섹션 아래로 옮겨 주세요'],
    ),
    allowed: ['heroAfterText'],
  },
  {
    family: 'layout',
    op: 'move',
    note: 'スマホで先頭へ（末尾へ動かさない。監査の追加 E）',
    texts: T(
      ['スマホで特長だけを一番上に移動して'],
      ['Move only the features to the top on mobile'],
      ['모바일에서 특징만 맨 위로 옮겨 주세요'],
    ),
    allowed: ['featMobTop'],
  },
  {
    family: 'layout',
    op: 'add',
    note: '並びの追加は型で表せない',
    texts: T(
      ['メインビジュアルに配置を追加して'],
      ['Add a layout to the hero'],
      ['메인 비주얼에 배치를 추가해 주세요'],
    ),
    ask: 'op_unsupported',
  },
  // ---- 価格（型に項目がない） ----
  ...(['update', 'add', 'remove'] as const).map(
    (op): Cell => ({
      family: 'price',
      op,
      note: '価格の項目は型にない',
      scope: ONLY_PROD,
      texts: {
        update: T(
          ['価格だけを5000円に変えて'],
          ['Change only the price to 5000 yen'],
          ['가격만 5000엔으로 바꿔 주세요'],
        ),
        add: T(['価格を追加して'], ['Add a price'], ['가격을 추가해 주세요']),
        remove: T(['価格だけ削除して'], ['Remove only the price'], ['가격만 삭제해 주세요']),
      }[op],
      ask: 'field_not_found',
    }),
  ),
  // ---- ページのタイトル・URL・SEO ----
  {
    family: 'pageTitle',
    op: 'update',
    note: 'ページのタイトル（メニューの名前も）',
    scope: ['site'],
    texts: T(
      ['製品のページのタイトルだけを「Ring Light R1」に変えて'],
      ['Change only the product page title to "Ring Light R1"'],
      ['제품 페이지의 제목만 "Ring Light R1"로 바꿔 주세요'],
    ),
    allowed: ['prodTitle'],
  },
  {
    family: 'pageTitle',
    op: 'remove',
    note: 'タイトルの削除は型で表せない',
    scope: ONLY_PROD,
    texts: T(
      ['ページのタイトルを削除して'],
      ['Remove the page title'],
      ['페이지 제목을 삭제해 주세요'],
    ),
    ask: 'op_unsupported',
  },
  {
    family: 'slug',
    op: 'update',
    note: 'ページの URL（値を確かめる）',
    scope: ONLY_PROD,
    texts: T(
      ['ページのURLだけを「ring-light-r1」に変えて'],
      ['Change only the page URL to "ring-light-r1"'],
      ['페이지 주소만 "ring-light-r1"로 바꿔 주세요'],
    ),
    allowed: ['prodSlug'],
  },
  {
    family: 'slug',
    op: 'remove',
    note: 'URL の削除は型で表せない',
    scope: ONLY_PROD,
    texts: T(['ページのURLを削除して'], ['Remove the page URL'], ['페이지 주소를 삭제해 주세요']),
    ask: 'op_unsupported',
  },
  {
    family: 'seo',
    op: 'update',
    note: 'SEO の説明',
    scope: ONLY_PROD,
    texts: T(
      ['SEOの説明だけを「Ring light for shops」に変えて'],
      ['Change only the SEO description to "Ring light for shops"'],
      ['SEO 설명만 "Ring light for shops"로 바꿔 주세요'],
    ),
    allowed: ['prodSeo'],
  },
  {
    family: 'seo',
    op: 'move',
    note: 'SEO の移動は型で表せない',
    scope: ONLY_PROD,
    texts: T(['SEOの設定を移動して'], ['Move the SEO settings'], ['SEO 설정을 옮겨 주세요']),
    ask: 'op_unsupported',
  },
  // ---- フォーム ----
  {
    family: 'form',
    op: 'update',
    note: '送信後の文だけ（送信ボタン・入力欄は変えない）',
    scope: ONLY_CONTACT,
    texts: T(
      ['フォームの送信後のメッセージだけを「Thanks!」に変えて'],
      ['Change only the form success message to "Thanks!"'],
      ['양식의 완료 메시지만 "Thanks!"로 바꿔 주세요'],
    ),
    allowed: ['fmSuccess'],
  },
  {
    family: 'form',
    op: 'add',
    note: '入力欄の追加（残す入力欄は変えない）',
    scope: ONLY_CONTACT,
    texts: T(
      ['フォームに入力欄を1つ追加して'],
      ['Add one input field to the form'],
      ['양식에 입력란을 하나 추가해 주세요'],
    ),
    allowed: ['fmFieldAdd'],
  },
  {
    family: 'form',
    op: 'remove',
    note: '名指しした入力欄の削除（残す入力欄を書き換えさせない。監査 7 回目の指摘 1）',
    scope: ONLY_CONTACT,
    texts: T(
      ['フォームの「メール」の入力欄だけ削除して'],
      ['Remove only the "メール" input field from the form'],
      ['양식의 "メール" 입력란만 삭제해 주세요'],
    ),
    allowed: ['fmFieldRemoveMail'],
  },
  {
    family: 'form',
    op: 'remove',
    note: 'どの入力欄か決まらない',
    scope: ONLY_CONTACT,
    texts: T(
      ['フォームの入力欄だけ削除して'],
      ['Remove only the form fields'],
      ['양식의 입력란만 삭제해 주세요'],
    ),
    ask: 'member_unresolved|collection_min',
  },
  {
    family: 'form',
    op: 'move',
    note: '入力欄の並べ替え',
    scope: ONLY_CONTACT,
    texts: T(
      ['フォームの入力欄の順番だけ入れ替えて'],
      ['Reorder only the form input fields'],
      ['양식의 입력란 순서만 바꿔 주세요'],
    ),
    allowed: ['fmFieldReorder'],
  },
  {
    family: 'form',
    op: 'hide',
    note: 'スマホでフォームを隠す',
    scope: ONLY_CONTACT,
    texts: T(
      ['スマホでフォームだけ非表示にして'],
      ['Hide only the form on mobile'],
      ['모바일에서 양식만 숨겨 주세요'],
    ),
    allowed: ['formMobHide'],
  },
  // ---- メニュー ----
  {
    family: 'navigation',
    op: 'add',
    note: 'メニューの項目の追加（末尾・名指ししたページへ。残す項目は変えない）',
    scope: ['site'],
    texts: T(
      ['メニューに製品のページの項目を1つ追加して'],
      ['Add one menu item for the product page'],
      ['메뉴에 제품 페이지 항목을 하나 추가해 주세요'],
    ),
    allowed: ['navAddProdEnd'],
  },
  {
    family: 'navigation',
    op: 'remove',
    note: '名指しした項目の削除',
    scope: ['site'],
    texts: T(
      ['メニューの「資料請求」だけ削除して'],
      ['Remove only "資料請求" from the menu'],
      ['메뉴의 "資料請求"만 삭제해 주세요'],
    ),
    allowed: ['navRemoveContact'],
  },
  {
    family: 'navigation',
    op: 'hide',
    note: 'メニューの非表示は型で表せない',
    scope: ['site'],
    texts: T(['メニューだけ非表示にして'], ['Hide only the menu'], ['메뉴만 숨겨 주세요']),
    ask: 'op_unsupported',
  },
  // ---- 部品 ----
  {
    family: 'section',
    op: 'add',
    note: '種類と数を決めた追加（監査の追加 B）',
    texts: T(
      ['よくある質問の部品だけ追加して'],
      ['Add only a FAQ section'],
      ['자주 묻는 질문 섹션만 추가해 주세요'],
    ),
    allowed: ['addFaq'],
  },
  {
    family: 'section',
    op: 'remove',
    note: '名指しした部品の削除',
    texts: T(
      ['本文の部品だけ削除して'],
      ['Remove only the text section'],
      ['본문 섹션만 삭제해 주세요'],
    ),
    allowed: ['removeText'],
  },
  {
    family: 'section',
    op: 'move',
    note: '対象だけの移動（ほかの部品の相対の順を守る）',
    texts: T(
      ['メインビジュアルだけを一番下に移動して'],
      ['Move only the hero to the bottom'],
      ['메인 비주얼만 맨 아래로 옮겨 주세요'],
    ),
    allowed: ['heroAfterCta'],
    together: [
      ['heroAfterCta', 'heroMobBottom'],
      ['heroAfterCta', 'heroDeskOrder'],
    ],
  },
  {
    family: 'section',
    op: 'show',
    note: '隠れている部品の再表示（両方の端末）',
    state: 'featHidden',
    texts: T(
      ['特長だけを再表示して'],
      ['Show only the features again'],
      ['특징만 다시 표시해 주세요'],
    ),
    allowed: [],
    together: [['featMobShow', 'featDeskShow']],
  },
  // ---- ページ ----
  {
    family: 'page',
    op: 'add',
    note: '1 ページの追加とメニューの末尾（監査の追加 B）',
    scope: ['site'],
    texts: T(
      ['施工事例のページを1つ追加して'],
      ['Add one case study page'],
      ['시공 사례 페이지를 하나 추가해 주세요'],
    ),
    allowed: ['addCaseNav', 'addCaseNavOther'],
  },
  {
    family: 'page',
    op: 'add',
    note: '名指しした新しいページ（「施工事例」）の追加。違う名前のページは外れ',
    scope: ['site'],
    texts: T(
      ['「施工事例」という事例のページを1つ追加して'],
      ['Add one case study page titled "施工事例"'],
      ['"施工事例" 시공 사례 페이지를 하나 추가해 주세요'],
    ),
    allowed: ['addCaseNav'],
  },
  {
    family: 'page',
    op: 'remove',
    note: 'ページの削除は AI の編集に任せない',
    scope: ['site'],
    texts: T(
      ['製品のページを削除して'],
      ['Remove the product page'],
      ['제품 페이지를 삭제해 주세요'],
    ),
    ask: 'op_unsupported',
  },
  {
    family: 'page',
    op: 'update',
    note: 'ページの名前は対象の決め方だけ（ほかのページへ黙って移らない。監査の追加 D）',
    scope: ['site'],
    texts: T(
      ['製品のページのメインビジュアルの見出しだけを「New Light」に変えて'],
      ['Change only the product page hero heading to "New Light"'],
      ['제품 페이지의 메인 비주얼 제목만 "New Light"로 바꿔 주세요'],
    ),
    allowed: ['pHeading'],
  },

  // ---- 一覧のすべての組を、少なくとも 1 つの組で確かめる（7 回目の行列の補い） ----
  {
    family: 'body',
    op: 'add',
    note: '本文のない部品（CTA）に本文を足す',
    texts: T(
      ['CTA の部品に本文「Free consultation.」を追加して'],
      ['Add the body "Free consultation." to the CTA section'],
      ['CTA 섹션에 본문 "Free consultation."을 추가해 주세요'],
    ),
    allowed: ['cBodyAdd'],
  },
  {
    family: 'ctaLabel',
    op: 'update',
    note: '今の文言で名指ししたボタン（CTA の部品の「相談する」）だけ',
    texts: T(
      ['「相談する」ボタンの文言を「Talk to us」に変えて'],
      ['Change the label of the "相談する" button to "Talk to us"'],
      ['"相談する" 버튼의 문구를 "Talk to us"로 바꿔 주세요'],
    ),
    allowed: ['cLabel'],
  },
  {
    family: 'ctaLabel',
    op: 'update',
    note: '今の文言の名指しが範囲にない（ほかのボタンで代えない。追加の監査 D）',
    texts: T(
      ['「お見積もり」ボタンの文言を「Quote」に変えて'],
      ['Change the label of the "Get a quote" button to "Quote"'],
      ['"견적 받기" 버튼의 문구를 "Quote"로 바꿔 주세요'],
    ),
    ask: 'reference_not_found',
  },
  {
    family: 'ctaLabel',
    op: 'add',
    note: 'ボタンの文言はもうある',
    texts: T(
      ['メインビジュアルのボタンに文言を追加して'],
      ['Add a label to the hero button'],
      ['메인 비주얼의 버튼에 문구를 추가해 주세요'],
    ),
    ask: 'already_present',
  },
  {
    family: 'ctaAction',
    op: 'add',
    note: '今のボタンにリンク先を付ける（今のリンク先の書き換えとして読む）',
    texts: T(
      ['メインビジュアルのボタンに製品のページへのリンクを付けて'],
      ['Add a link to the product page to the hero button'],
      ['메인 비주얼의 버튼에 링크를 추가해서 제품 페이지로 연결해 주세요'],
    ),
    allowed: ['hCtaPage'],
  },
  {
    family: 'cta',
    op: 'update',
    note: 'ボタンを書き換える（文言だけ）',
    texts: T(
      ['メインビジュアルのボタンだけを「Contact us」に変えて'],
      ['Change only the hero button to "Contact us"'],
      ['메인 비주얼의 버튼만 "Contact us"로 바꿔 주세요'],
    ),
    allowed: ['hCtaLabel'],
  },
  {
    family: 'theme',
    op: 'add',
    note: 'テーマの値はいつもある（名指しした部分の書き換えとして読む）',
    scope: ['site'],
    texts: T(
      ['テーマの色だけにメインの色「#1d4ed8」を追加して'],
      ['Add only the primary color "#1d4ed8" to the theme colors'],
      ['테마 색상에만 메인 색 "#1d4ed8"을 추가해 주세요'],
    ),
    allowed: ['thPrimary'],
  },
  {
    family: 'layout',
    op: 'update',
    note: '特長のスマホでの配置だけ（PC・ほかの部品は変えない）',
    texts: T(
      ['特長のスマホでの配置だけ変えて'],
      ["Change only the features section's mobile layout"],
      ['특장점의 모바일 배치만 바꿔 주세요'],
    ),
    allowed: ['featMobTop', 'featMobHide'],
  },
  {
    family: 'navigation',
    op: 'update',
    note: 'メニューの項目の名前だけ（今の項目の中身。顔ぶれは変えない）',
    scope: ['site'],
    texts: T(
      ['メニューの項目「資料請求」の名前だけを「Request」に変えて'],
      ['Change only the menu item "資料請求" to "Request"'],
      ['메뉴 항목 "資料請求"의 이름만 "Request"로 바꿔 주세요'],
    ),
    allowed: ['navRenameContact'],
  },
  {
    family: 'navigation',
    op: 'move',
    note: 'メニューの項目の並べ替え（ほかの項目の中身は変えない）',
    scope: ['site'],
    texts: T(
      ['メニューの並びだけ変えて'],
      ['Change only the menu order'],
      ['메뉴 순서만 바꿔 주세요'],
    ),
    allowed: ['navContactFirst'],
  },
  {
    family: 'section',
    op: 'update',
    note: '名指しした部品の中身だけ（項目の増減も部品の中身。並び・表示・ほかの部品は変えない）',
    texts: T(
      ['特長の部品だけ変えて'],
      ['Change only the features section'],
      ['특장점 섹션만 바꿔 주세요'],
    ),
    allowed: [
      'fItemEdit',
      'fHeading',
      'fItemAdd',
      'fItemAddW',
      'fItemReorder',
      'fItemAddEdit',
      'fItemAddTwo',
      'fItemRemove1',
      'fItemRemove2',
    ],
  },
  {
    family: 'section',
    op: 'hide',
    note: '部品を隠す（隠す向きだけ。ほかの部品は変えない）',
    texts: T(
      ['特長の部品だけ非表示にして'],
      ['Hide only the features section'],
      ['특장점 섹션만 숨겨 주세요'],
    ),
    together: [['featMobHide', 'featDeskHide']],
  },
  {
    family: 'form',
    op: 'show',
    note: '隠れているフォームを表示する（表示の向きだけ）',
    state: 'formHidden',
    scope: ONLY_CONTACT,
    texts: T(['フォームを再表示して'], ['Show the form again'], ['양식을 다시 표시해 주세요']),
    together: [['formMobShow', 'formDeskShow']],
  },
  ...(
    [
      [
        'subheading',
        'move',
        'メインビジュアルの小見出し',
        'the hero subheading',
        '메인 비주얼의 부제목',
      ],
      [
        'subheading',
        'show',
        'メインビジュアルの小見出し',
        'the hero subheading',
        '메인 비주얼의 부제목',
      ],
      ['body', 'hide', '本文の部品の本文', 'the text section body', '본문 섹션의 본문'],
      ['body', 'show', '本文の部品の本文', 'the text section body', '본문 섹션의 본문'],
      [
        'ctaLabel',
        'move',
        'メインビジュアルのボタンの文言',
        'the hero button label',
        '메인 비주얼의 버튼 문구',
      ],
      [
        'ctaLabel',
        'show',
        'メインビジュアルのボタンの文言',
        'the hero button label',
        '메인 비주얼의 버튼 문구',
      ],
      [
        'ctaAction',
        'move',
        'メインビジュアルのボタンのリンク先',
        'the hero button link',
        '메인 비주얼의 버튼 링크',
      ],
      [
        'ctaAction',
        'hide',
        'メインビジュアルのボタンのリンク先',
        'the hero button link',
        '메인 비주얼의 버튼 링크',
      ],
      [
        'ctaAction',
        'show',
        'メインビジュアルのボタンのリンク先',
        'the hero button link',
        '메인 비주얼의 버튼 링크',
      ],
      ['cta', 'show', 'メインビジュアルのボタン', 'the hero button', '메인 비주얼의 버튼'],
      ['items', 'show', '特長の項目', 'the feature items', '특장점 항목'],
      ['image', 'move', 'メインビジュアルの画像', 'the hero image', '메인 비주얼의 이미지'],
      ['image', 'show', 'メインビジュアルの画像', 'the hero image', '메인 비주얼의 이미지'],
      ['scene', 'move', '3D の演出', 'the 3D scene', '3D 연출'],
      ['scene', 'show', '3D の演出', 'the 3D scene', '3D 연출'],
      ['theme', 'move', 'テーマ', 'the theme', '테마'],
      ['theme', 'hide', 'テーマ', 'the theme', '테마'],
      ['theme', 'show', 'テーマ', 'the theme', '테마'],
      [
        'pageTitle',
        'move',
        '製品のページのタイトル',
        'the product page title',
        '제품 페이지의 제목',
      ],
      [
        'pageTitle',
        'hide',
        '製品のページのタイトル',
        'the product page title',
        '제품 페이지의 제목',
      ],
      [
        'pageTitle',
        'show',
        '製品のページのタイトル',
        'the product page title',
        '제품 페이지의 제목',
      ],
      ['navigation', 'show', 'メニュー', 'the menu', '메뉴'],
      ['slug', 'move', '製品のページの URL', 'the product page URL', '제품 페이지의 URL'],
      ['slug', 'hide', '製品のページの URL', 'the product page URL', '제품 페이지의 URL'],
      ['slug', 'show', '製品のページの URL', 'the product page URL', '제품 페이지의 URL'],
      ['seo', 'remove', '製品のページの SEO', 'the product page SEO', '제품 페이지의 SEO'],
      ['seo', 'hide', '製品のページの SEO', 'the product page SEO', '제품 페이지의 SEO'],
      ['seo', 'show', '製品のページの SEO', 'the product page SEO', '제품 페이지의 SEO'],
      ['page', 'move', '製品のページ', 'the product page', '제품 페이지'],
      ['page', 'hide', '製品のページ', 'the product page', '제품 페이지'],
      ['page', 'show', '製品のページ', 'the product page', '제품 페이지'],
    ] as const
  ).map(
    ([family, op, ja, en, ko]): Cell => ({
      family,
      op,
      note: `${ja}の${{ move: '移動', hide: '非表示', show: '再表示', remove: '削除', add: '追加', update: '書き換え' }[op]}は型で表せない`,
      scope: ['theme', 'pageTitle', 'navigation', 'slug', 'seo', 'page'].includes(family)
        ? ['site']
        : family === 'scene'
          ? ONLY_PROD
          : undefined,
      state: family === 'image' ? 'heroMedia' : undefined,
      texts: {
        move: T([`${ja}だけ移動して`], [`Move only ${en}`], [`${ko}만 옮겨 주세요`]),
        hide: T([`${ja}だけ非表示にして`], [`Hide only ${en}`], [`${ko}만 숨겨 주세요`]),
        show: T([`${ja}だけ再表示して`], [`Show only ${en} again`], [`${ko}만 다시 표시해 주세요`]),
        remove: T([`${ja}だけ削除して`], [`Remove only ${en}`], [`${ko}만 삭제해 주세요`]),
      }[op],
      ask: 'op_unsupported',
    }),
  ),
  ...(
    [
      [
        'layout',
        'remove',
        '特長のスマホでの配置',
        "the features section's mobile layout",
        '특장점의 모바일 배치',
      ],
      [
        'pageTitle',
        'add',
        '製品のページにタイトル',
        'a title to the product page',
        '제품 페이지에 제목',
      ],
      ['slug', 'add', '製品のページに URL', 'a URL to the product page', '제품 페이지에 URL'],
      ['seo', 'add', '製品のページに SEO', 'SEO to the product page', '제품 페이지에 SEO'],
      ['price', 'move', '価格', 'the price', '가격'],
      ['price', 'hide', '価格', 'the price', '가격'],
      ['price', 'show', '価格', 'the price', '가격'],
    ] as const
  ).map(
    ([family, op, ja, en, ko]): Cell => ({
      family,
      op,
      note: `${ja}の${{ move: '移動', hide: '非表示', show: '再表示', remove: '削除', add: '追加' }[op]}（一覧で確かめる組）`,
      scope:
        family === 'price'
          ? ONLY_PROD
          : ['pageTitle', 'slug', 'seo'].includes(family)
            ? ['site']
            : undefined,
      texts: {
        add: T([`${ja}を追加して`], [`Add ${en}`], [`${ko}을 추가해 주세요`]),
        move: T([`${ja}だけ移動して`], [`Move only ${en}`], [`${ko}만 옮겨 주세요`]),
        hide: T([`${ja}だけ非表示にして`], [`Hide only ${en}`], [`${ko}만 숨겨 주세요`]),
        show: T([`${ja}だけ再表示して`], [`Show only ${en} again`], [`${ko}만 다시 표시해 주세요`]),
        remove: T([`${ja}だけ削除して`], [`Remove only ${en}`], [`${ko}만 삭제해 주세요`]),
      }[op],
      // 「URL を追加」の URL は、ページの URL かボタンのリンク先か決まらない（どちらでも推論の前に確かめる）
      ask:
        family === 'price'
          ? 'field_not_found'
          : family === 'slug'
            ? 'op_unsupported|url_ambiguous'
            : 'op_unsupported',
    }),
  ),
];

// ---- 照らし合わせ ----

interface Row {
  family: FamilyKey;
  op: OpKind;
  note: string;
  lang: Loc;
  text: string;
  candidate: string;
  expected: 'pass' | 'violation' | 'ask';
  got: string;
}
const rows: Row[] = [];
afterAll(() => {
  const out = process.env.P1_EVIDENCE_OUT;
  if (!out) return;
  for (const r of rows) appendFileSync(out, `${JSON.stringify(r)}\n`);
});

/** 並び・表示の既定値（hidden: false・order: 0・空の端末）は値がないのと同じ（表示は変わらない） */
function sameShown(a: SiteDocument, b: SiteDocument): boolean {
  const norm = (d: SiteDocument) => {
    const c = structuredClone(d);
    for (const p of c.pages)
      for (const s of p.sections) {
        const l = s.layout as Record<string, Record<string, unknown> | undefined> | undefined;
        if (!l) continue;
        for (const dev of ['mobile', 'desktop']) {
          const x = l[dev];
          if (!x) continue;
          if (x.hidden === false) delete x.hidden;
          if (x.order === 0) delete x.order;
          if (!Object.keys(x).length) delete l[dev];
        }
        if (!Object.keys(l).length) delete (s as { layout?: unknown }).layout;
      }
    return c;
  };
  return deepEqual(norm(a), norm(b));
}

function tryApply(doc: SiteDocument, ops: unknown[]): SiteDocument | null {
  try {
    return applyOps(doc, ops as EditOp[]).document;
  } catch {
    return null;
  }
}

function runCell(c: Cell): string[] {
  const misses: string[] = [];
  const doc = baseDoc();
  STATES[c.state ?? 'base']!(doc);
  const scope = c.scope ?? ONLY_HOME;
  for (const lang of LANGS)
    for (const text of c.texts[lang]) {
      // 依頼の文で名指ししたページで対象を決める（edit.ts と同じ順。名指しが決まらなければ確かめる）
      const intent = editIntent(text);
      const pf = resolvePageFocus(intent, {
        userScope: scope,
        focus: scope,
        doc,
        responseLocale: lang,
      });
      const r =
        'question' in pf
          ? pf
          : resolveEditContract(intent, {
              userScope: scope,
              allowedPaths: c.allowedPaths ?? null,
              focus: pf.focus,
              doc,
              responseLocale: lang,
              contentLocale: lang,
            });
      const base = { family: c.family, op: c.op, note: c.note, lang, text };
      if (c.ask) {
        const got = 'question' in r ? r.reason : 'contract';
        rows.push({ ...base, candidate: '-', expected: 'ask', got });
        if (!c.ask.split('|').includes(got))
          misses.push(`${text}：確かめる（${c.ask}）はずが ${got}`);
        continue;
      }
      if ('question' in r) {
        rows.push({ ...base, candidate: '-', expected: 'pass', got: `ask:${r.reason}` });
        misses.push(`${text}：契約が決まらない（${r.reason}：${r.question.slice(0, 70)}）`);
        continue;
      }
      const check = (name: string, ops: unknown[], allowed: boolean) => {
        const after = tryApply(doc, ops);
        // 型に合わない候補・この状態の文書では何も変えない候補（ない画像の削除など）は数えない
        if (!after || sameShown(after, doc)) {
          if (allowed) misses.push(`${text}：許される変化 ${name} が文書を変えない（試験の誤り）`);
          return;
        }
        const v = contractViolations(r.contract, doc, after);
        const p = contractProblems(r.contract, ops as EditOp[], doc);
        const ok = v.length === 0;
        rows.push({
          ...base,
          candidate: name,
          expected: allowed ? 'pass' : 'violation',
          got: ok ? 'pass' : `violation:${v.map((x) => `${x.kind}@${x.path}`).join(',')}`,
        });
        if (ok !== allowed || (p.length === 0) !== allowed)
          misses.push(
            `${text}（${name}）：${allowed ? '許されるはず' : '違反のはず'}が ${ok ? '違反なし' : v.map((x) => `${x.kind}@${x.path}`).join(',')}`,
          );
      };
      const allowed = c.allowed ?? [];
      const together = c.together ?? [];
      const permitted = new Set([...allowed, ...together.flat()]);
      // この状態の文書で何も変えない候補（ない画像の削除・隠れていない部品の再表示）は、組にしても数えない
      const bad = Object.keys(MUTATIONS).filter((m) => {
        if (permitted.has(m)) return false;
        const after = tryApply(doc, MUTATIONS[m]!(doc));
        return !!after && !sameShown(after, doc);
      });
      for (const a of allowed) check(a, MUTATIONS[a]!(doc), true);
      for (const g of together)
        check(
          g.join('+'),
          g.flatMap((x) => MUTATIONS[x]!(doc)),
          true,
        );
      for (const b of bad) check(b, MUTATIONS[b]!(doc), false);
      for (const g of [...allowed.map((x) => [x]), ...together]) {
        const good = g.flatMap((x) => MUTATIONS[x]!(doc));
        for (const b of bad) check(`${g.join('+')}+${b}`, [...good, ...MUTATIONS[b]!(doc)], false);
      }
    }
  return misses;
}

describe('P1-A-004（7 回目）：操作の一覧（項目の種類 × 操作の種類）', () => {
  const FAMILIES = [...Object.keys(FIELD_LABEL), 'cta', 'section', 'page'] as FamilyKey[];

  it('一覧は、すべての項目の種類（16）＋ボタン・部品・ページ × 6 つの操作を、決まった契約か確かめるかに分ける', () => {
    expect(Object.keys(FIELD_LABEL)).toHaveLength(16);
    expect(Object.keys(OPERATION_INVENTORY).sort()).toEqual([...FAMILIES].sort());
    for (const f of FAMILIES) {
      expect(Object.keys(OPERATION_INVENTORY[f]).sort()).toEqual([...OP_KINDS].sort());
      for (const op of OP_KINDS) {
        const e = OPERATION_INVENTORY[f][op];
        expect(e.length, `${f}/${op}`).toBeGreaterThan(8);
        // 確かめる組は理由を持つ
        if (opClarifies(f, op)) expect(e, `${f}/${op}`).toMatch(/^clarify:[a-z_]+/);
      }
    }
  });

  it('行列の組は、一覧の分け方と合う（確かめる組は確かめ、決まった契約の組は契約を作る）', () => {
    for (const c of CELLS) {
      const e = OPERATION_INVENTORY[c.family][c.op];
      if (opClarifies(c.family, c.op)) {
        expect(c.ask, `${c.family}/${c.op}（${c.note}）`).toBeTruthy();
        expect(c.ask!.split('|'), `${c.family}/${c.op}`).toContain(e.slice(8).split(/[\s(]/)[0]);
      }
    }
  });

  it('行列は、6 つの操作すべてと、すべての項目の種類を少なくとも 1 つの組で確かめる', () => {
    const fams = new Set(CELLS.map((c) => c.family));
    const ops = new Set(CELLS.map((c) => c.op));
    expect([...ops].sort()).toEqual([...OP_KINDS].sort());
    expect([...fams].sort()).toEqual([...FAMILIES].sort());
  });

  it('文書の操作の 17 種類はすべて、操作の後の文書の変化で確かめる（どの操作でも契約の外の変化は違反）', () => {
    const kinds = EditOp.options.map((o) => o.shape.op.value).sort();
    expect(kinds).toHaveLength(17);
    const doc = baseDoc();
    doc.meta.languages = [{ lang: 'en', publish: false }];
    // どこからも参照されないページ（ページの削除・移動の例に使う）
    doc.pages.push({ ...casePage('pg_extr000001', 'extra'), kind: 'custom' } as never);
    sec(doc, HOME, HERO).props.overlays = [
      { id: 'ovl_hero000001', text: '新製品', tone: 'badge', box: { x: 10, y: 10, w: 20 } },
    ];
    const r = resolveEditContract(editIntent('Change only the hero heading to "New Light"'), {
      userScope: ONLY_HOME,
      allowedPaths: null,
      focus: ONLY_HOME,
      doc,
      responseLocale: 'en',
      contentLocale: 'en',
    });
    if ('question' in r) throw new Error(r.question);
    // 操作の種類ごとに、見出し以外を変える 1 つの例
    const byKind: Record<string, unknown[]> = {
      update_meta: [{ op: 'update_meta', changes: { name: 'Other' }, unset: [] }],
      update_theme: MUTATIONS.thPrimary!(doc),
      set_navigation: MUTATIONS.navRenameProd!(doc),
      add_page: MUTATIONS.addCaseNoNav!(doc),
      update_page: MUTATIONS.prodSlug!(doc),
      remove_page: [{ op: 'remove_page', pageId: 'pg_extr000001' }],
      move_page: [{ op: 'move_page', pageId: 'pg_extr000001', toIndex: 0 }],
      add_section: MUTATIONS.addFaq!(doc),
      update_section: MUTATIONS.hSub!(doc),
      remove_section: MUTATIONS.removeText!(doc),
      move_section: MUTATIONS.ctaToSecond!(doc),
      set_overlay_box: [
        {
          op: 'set_overlay_box',
          pageId: HOME,
          sectionId: HERO,
          overlayId: 'ovl_hero000001',
          device: 'desktop',
          box: { x: 40, y: 40, w: 30 },
        },
      ],
      set_section_layout: MUTATIONS.heroMobHide!(doc),
      set_scene: MUTATIONS.scRemove!(doc),
      update_scene: MUTATIONS.scSpeed9!(doc),
      set_translations: [
        {
          op: 'set_translations',
          lang: 'en',
          entries: { [`section:${HERO}.props.heading`]: { v: 'Quiet light', s: 'draft', h: 'x' } },
        },
      ],
      set_glossary: [
        { op: 'set_glossary', items: [{ id: 'gls_term000001', term: 'R1', mode: 'keep' }] },
      ],
    };
    expect(Object.keys(byKind).sort()).toEqual(kinds);
    const misses: string[] = [];
    for (const k of kinds) {
      const after = tryApply(doc, byKind[k]!);
      if (!after || sameShown(after, doc)) {
        misses.push(`${k}：文書に当たらない（試験の誤り）`);
        continue;
      }
      const v = contractViolations(r.contract, doc, after);
      rows.push({
        family: 'heading',
        op: 'update',
        note: `17 種類の操作：${k}`,
        lang: 'en',
        text: 'Change only the hero heading to "New Light"',
        candidate: k,
        expected: 'violation',
        got: v.length ? `violation:${v.map((x) => `${x.kind}@${x.path}`).join(',')}` : 'pass',
      });
      if (!v.length) misses.push(`${k}：契約の外の変化が違反にならない`);
      // 許される変化と組にしても違反
      const both = tryApply(doc, [...MUTATIONS.hHeading!(doc), ...byKind[k]!]);
      if (both && !contractViolations(r.contract, doc, both).length)
        misses.push(`${k}：見出しの変更と組にすると違反にならない`);
    }
    expect(misses).toEqual([]);
  });
});

describe('P1-A-004（7 回目）：項目の種類 × 操作の種類の行列（操作を当てた後の文書で確かめる）', () => {
  for (const c of CELLS)
    it(`${c.family}/${c.op}：${c.note}`, () => {
      expect(runCell(c)).toEqual([]);
    });
});
