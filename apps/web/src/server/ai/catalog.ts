import { SCENE_PRESET_LABELS, type ScenePreset } from '@mirai/site-schema';

/**
 * AI が使える部品の一覧（演出カタログ）。プロンプトに入れ、生成ジョブに版を記録する。
 * 部品や説明を変えたら版を上げる（評価の比較条件になる）。
 */
export const CATALOG_VERSION = 'catalog-2026-12-08.1';

export const SECTION_CATALOG: Record<string, string> = {
  hero: 'メインビジュアル。props: eyebrow?（小見出し）, heading（見出し）, subheading?（説明）, primaryCta?, secondaryCta?',
  text: '本文。props: heading?, body（改行可）',
  features: '特長の一覧。props: heading?, items: [{title, body}]（3〜6件）',
  specs:
    '仕様表。props: heading?, rows: [{label, value, factKey?}], note?。値は事業情報にあるものだけ',
  cases:
    '事例の一覧。props: heading?, items: [{title, summary}]。確認済みの実績・事例がある場合だけ',
  cta: '行動の呼びかけ。props: heading, body?, primary（CTA）, secondary?',
  contact_form:
    'フォーム。props: heading, body?, purpose（inquiry=問い合わせ, document_request=資料請求, reservation=予約）, submitLabel?, successMessage?',
  faq: 'よくある質問。props: heading?, items: [{question, answer}]',
};

export const SCENE_CATALOG: Record<ScenePreset, string> = {
  product_turntable: `${SCENE_PRESET_LABELS.product_turntable}：製品を台の上で回転させる。製品紹介・商品ページ向け`,
  scroll_explainer: `${SCENE_PRESET_LABELS.scroll_explainer}：スクロールに合わせて視点を変え、段階ごとに説明する。サービス・仕組みの解説向け。steps に各段階の短い説明（3〜5件）`,
  spatial_exhibit: `${SCENE_PRESET_LABELS.spatial_exhibit}：展示室の台座に置き、注目点からページへ案内する。ショールーム・展示・空間演出向け。hotspots に注目点（2〜4件、to で移動先）`,
};

export const PAGE_KINDS =
  'home（トップ）, product（製品）, service（サービス）, case（事例）, about（会社情報）, contact（問い合わせ）, custom（その他）';

/** CTA の行き先の書き方 */
export const CTA_TARGETS =
  'to は "page:<ページのkey>"（サイト内のページ）, "tel:<電話番号>", "mailto:<メールアドレス>", "https://…" のいずれか。電話番号・メールアドレスは事業情報にあるものだけ';
