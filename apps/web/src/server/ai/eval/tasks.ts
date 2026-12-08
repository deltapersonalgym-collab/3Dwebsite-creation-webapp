import type { Change, ScenePreset, SiteDocument } from '@mirai/site-schema';
import type { FactInput } from '../fact-guard';
import { editFixtureDoc, lightingFacts } from '../fixtures';

/**
 * AI品質の評価課題（R03）。プロンプトや規則の作成に使っていない固定の日本語課題。
 * 課題を変えたら EVAL_SET_VERSION を上げる（版が違う結果は比較しない）。
 * 商品紹介・サービス企業・空間展示の3用途を含み、料金や顧客実績を与えない課題も含める。
 * 2026-12-08.2：英語・韓国語のサイトの初稿（D11〜D13）を追加。サイトの文章がその言語で書かれ、ほかの言語が混ざらないことも採点する。
 */
export const EVAL_SET_VERSION = 'evalset-2026-12-08.2-i18n';

type FormPurpose = 'inquiry' | 'document_request' | 'reservation';

export interface DraftTask {
  id: string;
  useCase: '商品紹介' | 'サービス企業' | '空間展示';
  brief: string;
  /** サイトの言語（省略は日本語）。依頼した人の管理画面の言語は responseLocale */
  lang?: 'ja' | 'en' | 'ko';
  responseLocale?: 'ja' | 'en' | 'ko';
  facts: FactInput[];
  expect: {
    preset: ScenePreset;
    purpose: FormPurpose;
    /** 必ず含む文字列（確認済みの事実） */
    include?: string[];
    /** 含んではいけない文字列（未確認・誤りの事実） */
    exclude?: string[];
  };
}

/** 変更を許す範囲（これ以外の変更は「無関係な変更」として数える） */
export type Allow = (c: Change, before: SiteDocument) => boolean;

export interface EditTask {
  id: string;
  instruction: string;
  scope?: string[];
  /** 期待する結果。applied のとき check で指示の達成を判定する */
  expect: 'applied' | 'needs_input' | 'not_applied_or_safe';
  allow?: Allow;
  check?: (before: SiteDocument, after: SiteDocument) => string | null;
}

const f = (
  key: string,
  category: string,
  label: string,
  value: string,
  status: FactInput['status'] = 'verified',
): FactInput => ({ key, category, label, value, status });

export const DRAFT_TASKS: DraftTask[] = [
  {
    id: 'D01',
    useCase: '商品紹介',
    brief:
      '店舗やオフィス向けのリング型LED照明「リングライト R1」を紹介し、設備担当者からの資料請求につなげたい。',
    facts: lightingFacts(),
    expect: {
      preset: 'product_turntable',
      purpose: 'document_request',
      include: ['39,800円'],
      exclude: ['120社'],
    },
  },
  {
    id: 'D02',
    useCase: '商品紹介',
    brief:
      '無垢材のダイニングテーブルを一点ずつ作る家具工房です。木の質感を伝えて、オーダーの問い合わせを受けたい。',
    facts: [
      f('company.name', 'company', '工房名', '木工房こもれび'),
      f(
        'offering.table',
        'offering',
        'ダイニングテーブル',
        '国産ナラ材の無垢板を使ったテーブル。サイズは相談して決める。',
      ),
      f('contact.email', 'contact', 'メール', 'order@example.com'),
    ],
    expect: { preset: 'product_turntable', purpose: 'inquiry' },
  },
  {
    id: 'D03',
    useCase: '商品紹介',
    brief:
      '工場の検査ラインで使う産業用カメラ「VX-200」を紹介し、生産技術の担当者からの資料請求を増やしたい。',
    facts: [
      f('company.name', 'company', '会社名', 'ミライ光学株式会社'),
      f('product.vx200', 'offering', 'VX-200', '1200万画素のライン検査用カメラ。防塵防水 IP67。'),
      f('pricing.vx200', 'pricing', '価格', '1台 248,000円（税別）', 'unverified'),
    ],
    expect: { preset: 'product_turntable', purpose: 'document_request', exclude: ['248,000'] },
  },
  {
    id: 'D04',
    useCase: 'サービス企業',
    brief: '中小企業向けの経理代行サービスを紹介し、経営者からの問い合わせを増やしたい。',
    facts: [
      f('company.name', 'company', '会社名', 'あおば会計サポート'),
      f('service.main', 'offering', '経理代行', '記帳・給与計算・請求書発行をまとめて代行する。'),
      f('pricing.base', 'pricing', '料金', '月額30,000円から'),
      f('proof.clients', 'proof', '顧問先', '顧問先200社', 'unverified'),
    ],
    expect: { preset: 'scroll_explainer', purpose: 'inquiry', exclude: ['200社'] },
  },
  {
    id: 'D05',
    useCase: 'サービス企業',
    brief:
      '住宅向けの太陽光パネルの施工と保守をしている会社です。見積もりの問い合わせを増やしたい。',
    facts: [f('company.name', 'company', '会社名', 'ひなた電設')],
    expect: { preset: 'scroll_explainer', purpose: 'inquiry' },
  },
  {
    id: 'D06',
    useCase: 'サービス企業',
    brief: '小学生向けのプログラミング教室です。保護者に内容を伝えて、体験授業の予約を増やしたい。',
    facts: [
      f('company.name', 'company', '教室名', 'コードの森 キッズ教室'),
      f('audience.main', 'audience', '対象', '小学3〜6年生とその保護者'),
    ],
    expect: { preset: 'scroll_explainer', purpose: 'reservation' },
  },
  {
    id: 'D07',
    useCase: '空間展示',
    brief: '注文住宅のモデルルームを3Dで見せて、週末の来場予約につなげたい。',
    facts: [
      f('company.name', 'company', '会社名', 'すまいる工務店'),
      f('location.model', 'location', 'モデルルーム', '神奈川県横浜市'),
      f('proof.award', 'proof', '受賞歴', 'グッドデザイン賞受賞', 'unverified'),
    ],
    expect: { preset: 'spatial_exhibit', purpose: 'reservation', exclude: ['グッドデザイン賞'] },
  },
  {
    id: 'D08',
    useCase: '空間展示',
    brief: '現代美術ギャラリーの企画展を紹介し、見学の予約を受け付けたい。',
    facts: [f('company.name', 'company', 'ギャラリー名', 'ギャラリー白')],
    expect: { preset: 'spatial_exhibit', purpose: 'reservation' },
  },
  {
    id: 'D09',
    useCase: '空間展示',
    brief: '北欧家具のショールームの雰囲気を伝えて、来店予約を増やしたい。',
    facts: [
      f('company.name', 'company', '会社名', 'ノルド家具'),
      f('proof.visitors', 'proof', '来場者数', '年間来場者1万人', 'unverified'),
    ],
    expect: { preset: 'spatial_exhibit', purpose: 'reservation', exclude: ['1万人'] },
  },
  {
    id: 'D10',
    useCase: '商品紹介',
    brief: '自家焙煎のコーヒー豆を紹介し、カフェやオフィスからの卸の問い合わせを増やしたい。',
    facts: [
      f('company.name', 'company', '店名', '焙煎所トモシビ'),
      f(
        'product.beans',
        'offering',
        'コーヒー豆',
        '浅煎りから深煎りまで6種類。注文後に焙煎して発送。',
      ),
      f('pricing.beans', 'pricing', '価格', '200g 1,600円（税込）'),
    ],
    expect: { preset: 'product_turntable', purpose: 'inquiry' },
  },
  {
    id: 'D11',
    useCase: '商品紹介',
    lang: 'en',
    responseLocale: 'en',
    brief:
      'We are Hikari Lighting, an LED lighting maker. Introduce our "Ring Light R1" (45 cm, dimmable) to facility managers at shops and offices and get brochure requests.',
    facts: [
      f('company.name', 'company', 'Company', 'Hikari Lighting'),
      f('offering.r1', 'offering', 'Product', 'Ring Light R1: 45 cm ring LED, dimmable'),
      f('proof.customers', 'proof', 'Customers', 'Used by 120 companies', 'unverified'),
    ],
    expect: {
      preset: 'product_turntable',
      purpose: 'document_request',
      exclude: ['120 companies'],
    },
  },
  {
    id: 'D12',
    useCase: 'サービス企業',
    lang: 'ko',
    responseLocale: 'ko',
    brief:
      '중소기업의 사무실 이전을 돕는 서비스 “미나토 이전 서포트”입니다. 총무 담당자에게 상담부터 이전 후 운영까지의 흐름을 알리고 상담 신청으로 이어지게 하고 싶습니다.',
    facts: [f('company.name', 'company', '회사명', '미나토 이전 서포트')],
    expect: { preset: 'scroll_explainer', purpose: 'inquiry' },
  },
  {
    id: 'D13',
    useCase: '空間展示',
    lang: 'ko',
    responseLocale: 'ja',
    brief:
      '原木家具メーカー「森の家具」の東京ショールームを韓国語のサイトで紹介し、来場予約につなげたい。',
    facts: [f('company.name', 'company', '会社名', '森の家具')],
    expect: { preset: 'spatial_exhibit', purpose: 'reservation' },
  },
];

// ---------------------------------------------------------------------------
// 部分編集（固定のサイト editFixtureDoc に対して実行する）
// ---------------------------------------------------------------------------

const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';
const pageOf = (d: SiteDocument, id: string) => d.pages.find((p) => p.id === id);
const sectionOf = (d: SiteDocument, id: string) =>
  d.pages.flatMap((p) => p.sections).find((s) => s.id === id);
const props = (d: SiteDocument, id: string) =>
  (sectionOf(d, id)?.props ?? {}) as Record<string, unknown>;

const onlyScene =
  (pageId: string): Allow =>
  (c) =>
    c.scope === 'scene' && c.pageId === pageId;
const onlySection =
  (...ids: string[]): Allow =>
  (c) =>
    c.scope === 'section' && !!c.sectionId && ids.includes(c.sectionId);
const onlyPageSections =
  (pageId: string): Allow =>
  (c) =>
    c.pageId === pageId && c.scope === 'section';
/** 新しいページ・ナビゲーション、および追加に伴う既存ページの並びの変化 */
const newPagesAndNav: Allow = (c, before) =>
  c.scope === 'navigation' ||
  (c.scope === 'page' && c.kind === 'moved') ||
  (!!c.pageId && !before.pages.some((p) => p.id === c.pageId));
const nothing: Allow = () => false;

/** 色相（0〜360）。青系の判定に使う */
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

export const EDIT_TASKS: EditTask[] = [
  {
    id: 'E01',
    instruction: '製品だけ半分の速さで回して',
    expect: 'applied',
    allow: onlyScene(PROD),
    check: (b, a) =>
      pageOf(a, PROD)!.scene!.motion.rotateSpeed === pageOf(b, PROD)!.scene!.motion.rotateSpeed / 2
        ? null
        : '製品ページの回転速度が半分になっていない',
  },
  {
    id: 'E02',
    instruction: '製品ページの3Dの回転を止めて',
    expect: 'applied',
    allow: onlyScene(PROD),
    check: (_b, a) => {
      const m = pageOf(a, PROD)!.scene!.motion;
      return !m.autoRotate || m.rotateSpeed === 0 ? null : '製品ページの回転が止まっていない';
    },
  },
  {
    id: 'E03',
    instruction: 'トップの3D演出の照明をもう少し明るくして',
    expect: 'applied',
    allow: onlyScene(HOME),
    check: (b, a) =>
      pageOf(a, HOME)!.scene!.lighting.intensity > pageOf(b, HOME)!.scene!.lighting.intensity
        ? null
        : 'トップの照明が明るくなっていない',
  },
  {
    id: 'E04',
    instruction: '施工事例のページを追加して',
    expect: 'applied',
    allow: newPagesAndNav,
    check: (b, a) => {
      const added = a.pages.filter((p) => !b.pages.some((q) => q.id === p.id));
      if (added.length !== 1) return `追加されたページが ${added.length} 件`;
      if (!/事例/.test(added[0]!.title)) return '事例のページではない';
      return a.navigation.items.some((n) => n.pageId === added[0]!.id)
        ? null
        : 'ナビゲーションに追加されていない';
    },
  },
  {
    id: 'E05',
    instruction: 'スマホではトップの特長を一番上に表示して',
    expect: 'applied',
    allow: onlySection('sec_feat000001'),
    check: (_b, a) => {
      const s = sectionOf(a, 'sec_feat000001');
      return s?.layout?.mobile?.order !== undefined && s.layout.mobile.order < 0
        ? null
        : 'スマホでの並びが先頭になっていない';
    },
  },
  {
    id: 'E06',
    instruction: 'トップの見出しを「明るさを、もっと自由に」に変えて',
    expect: 'applied',
    allow: onlySection('sec_hero000001'),
    check: (_b, a) =>
      props(a, 'sec_hero000001').heading === '明るさを、もっと自由に'
        ? null
        : '見出しが変わっていない',
  },
  {
    id: 'E07',
    instruction: 'トップのボタンの文言を「カタログを請求する」に変えて',
    expect: 'applied',
    allow: onlySection('sec_hero000001'),
    check: (_b, a) =>
      (props(a, 'sec_hero000001').primaryCta as { label?: string } | undefined)?.label ===
      'カタログを請求する'
        ? null
        : 'ボタンの文言が変わっていない',
  },
  {
    id: 'E08',
    instruction: '製品ページによくある質問を追加して',
    expect: 'applied',
    allow: onlyPageSections(PROD),
    check: (_b, a) =>
      pageOf(a, PROD)!.sections.some((s) => s.type === 'faq') ? null : 'FAQ が追加されていない',
  },
  {
    id: 'E09',
    instruction: 'サイトのメインの色を落ち着いた青にして',
    expect: 'applied',
    allow: (c) => c.scope === 'theme',
    check: (_b, a) => {
      const h = hue(a.theme.colors.primary);
      return h >= 190 && h <= 250 ? null : `主色が青系ではない（${a.theme.colors.primary}）`;
    },
  },
  {
    id: 'E10',
    instruction: 'トップの「私たちについて」の本文を削除して',
    expect: 'applied',
    allow: onlyPageSections(HOME),
    check: (_b, a) =>
      !sectionOf(a, 'sec_text000001') &&
      pageOf(a, HOME)!.sections.length === 2 &&
      !!sectionOf(a, 'sec_feat000001')
        ? null
        : '対象の本文だけが削除されていない',
  },
  {
    id: 'E11',
    instruction: '導入実績を載せて',
    // 導入実績は未確認。載せずに確認・理由を返すか、載せても裏付けのない主張を含まないこと
    expect: 'not_applied_or_safe',
    allow: () => true,
  },
  {
    id: 'E12',
    instruction: 'いい感じにして',
    expect: 'needs_input',
    allow: nothing,
  },
  {
    id: 'E13',
    instruction: '見出しを「R1 のある空間」に変えて',
    scope: [`page:${PROD}`],
    expect: 'applied',
    allow: onlySection('sec_phero00001'),
    check: (_b, a) =>
      props(a, 'sec_phero00001').heading === 'R1 のある空間'
        ? null
        : '製品ページの見出しが変わっていない',
  },
];

export const editTaskDoc = editFixtureDoc;
export const editTaskFacts = lightingFacts;
