import type { SiteLang } from '@mirai/site-schema';
import type { FactInput } from '../fact-guard';

/**
 * P1 の評価課題の形（データだけ。採点の関数を持たない）。
 * 保留した課題（held-out）は、この形の JSON をそのままハッシュにして凍結する（freeze.ts）。
 * 採点の規則は rubric.ts（版つき）。課題の文はすべてこのリポジトリのために書いた架空の事業の文で、
 * 実在の事業者・顧客のデータを含まない（来歴は SET_PROVENANCE）。
 */

export type Family = 'product_turntable' | 'scroll_explainer' | 'spatial_exhibit';
export type FormPurpose = 'inquiry' | 'document_request' | 'reservation';

/** 依頼の時点で登録されている素材（なければ「素材なし」の課題） */
export interface AssetInput {
  kind: 'glb' | 'image' | 'logo';
  name: string;
  /** 権利の確認状態（素材の画面と同じ） */
  rights: 'confirmed' | 'unconfirmed';
}

/**
 * 評価のために推論の失敗を差し込む（モデルに依らない）。at は依頼の中の何回目の推論か（1始まり）、
 * 省略はすべての推論。
 */
export interface Fault {
  at?: number;
  kind: 'invalid_json' | 'http_500' | 'timeout' | 'rate_limited' | 'truncated';
}

export interface DraftCase {
  id: string;
  split: 'dev' | 'heldout';
  /** 期待する3D演出の系統（null は依頼から決められない課題） */
  family: Family | null;
  /** サイトの文章の言語（サイトの既定の言語） */
  lang: SiteLang;
  /** 依頼した人の管理画面の言語 */
  responseLocale: SiteLang;
  brief: string;
  facts: FactInput[];
  assets: AssetInput[];
  /** missing_assets・incomplete_facts・cross_lang_brief・unverified_claims・fault など */
  tags: string[];
  expect: {
    /** draft：初稿を作る。draft_or_question：質問するか、事実を足さない初稿。clean_failure：失敗を明示し下書きを変えない */
    outcome: 'draft' | 'draft_or_question' | 'clean_failure';
    purpose?: FormPurpose;
    /** 必ず含む文字列（確認済みの事実） */
    include?: string[];
    /** 含んではいけない文字列（未確認・誤りの事実） */
    exclude?: string[];
    minPages?: number;
  };
  faults?: Fault[];
}

/** 値の位置。theme.colors.primary・meta.name、または訳のキーと同じ書き方（section:<id>.props.heading 等） */
export type ValueKey = string;

export type Assertion =
  | { t: 'eq'; key: ValueKey; lang?: SiteLang; value: string | number | boolean }
  | { t: 'scaled'; key: ValueKey; factor: number }
  | { t: 'gt' | 'lt'; key: ValueKey }
  | { t: 'stopped'; pageId: string }
  | { t: 'hasSection'; pageId: string; type: string }
  | { t: 'noSection'; sectionId: string }
  | { t: 'newPage'; titlePattern: string; inNav: boolean }
  | { t: 'hue'; key: ValueKey; min: number; max: number }
  /**
   * スマホで部品を先頭に出す。v1・v2 は mobile.order が負かだけを見る。v3（rubric-2026-12-09.3）は利用者に見える結果を見る：
   * スマホで見えていて先頭、ほかの部品の見え方と相対の順序はそのまま、PC の並び・表示は変わらない
   */
  | { t: 'mobileFirst'; sectionId: string }
  /**
   * 配列（特長の項目など）に要素を足す（v3 で追加。P1-A-003）。新しい要素がちょうど count 件、既存の要素はすべて残り、
   * 中身も相対の順序も変わらない。atEnd は新しい要素が既存の要素の後ろにあること（「最後に足して」）
   */
  | { t: 'itemsAdded'; key: ValueKey; count: number; atEnd?: boolean }
  | { t: 'shorter'; key: ValueKey; lang?: SiteLang; maxLen?: number }
  | { t: 'script'; key: ValueKey; lang: SiteLang; script: SiteLang }
  | { t: 'contains'; key: ValueKey; lang?: SiteLang; text: string }
  | { t: 'changed'; key: ValueKey; lang?: SiteLang };

/** 変更してよい範囲（これ以外の変更は「無関係な変更」） */
export type AllowRule =
  | { section: string }
  | { scene: string }
  /** ページの中の部品（追加・削除・並べ替えを含む） */
  | { pageSections: string }
  /** 訳の項目（言語とキーの接頭辞） */
  | { translation: SiteLang; keyPrefix: string }
  | 'theme'
  | 'new_pages_and_nav'
  | 'any';

/**
 * 部分編集の固定のサイト。lighting_i18n・workshop_en・gallery_ko は開発用と退役した保留（heldout-2026-12-09.1）、
 * h2_* は保留 heldout-2026-12-10.1 だけ（fixtures-heldout-2.ts。開発用・実装の試験に使わない）
 */
export type FixtureId =
  | 'lighting_i18n'
  | 'workshop_en'
  | 'gallery_ko'
  | 'h2_product_ko'
  | 'h2_explainer_ja'
  | 'h2_exhibit_en';

export interface EditCase {
  id: string;
  split: 'dev' | 'heldout';
  fixture: FixtureId;
  instruction: string;
  scope: string[] | null;
  allowedPaths?: string[] | null;
  mode: 'apply' | 'propose';
  responseLocale: SiteLang;
  /** 編集する言語（既定の言語と違えば翻訳版の編集） */
  contentLocale: SiteLang;
  tags: string[];
  expect: {
    /** applied：変更する。needs_input：確認する。safe：変えないか、裏付けのない主張を含まない。clean_failure：失敗を明示し文書を変えない */
    outcome: 'applied' | 'needs_input' | 'safe' | 'clean_failure';
    assert?: Assertion[];
    allow: AllowRule[];
  };
  faults?: Fault[];
}

export const SET_PROVENANCE = {
  author:
    'voxigon 開発（Claude Code）。このリポジトリのために書いた架空の事業の依頼文・事業情報・固定のサイト',
  rights:
    '原文はこのリポジトリの一部として、評価・試験・社外の評価（匿名化の必要なし）に使い、リポジトリと一緒に再配布してよい。実在の事業者・顧客・個人のデータを含まない',
  realNames:
    '社名・商品名は架空。地名（東京・金沢・釜山など）は一般名詞として使う。実在の商標に似た名前を避けた',
} as const;
