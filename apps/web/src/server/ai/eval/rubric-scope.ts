import type { Assertion } from './cases';

/**
 * 採点の規則 v2（rubric-2026-12-09.2）の「変えてよい値」（P1-A-003）。課題（cases の allow）は凍結のまま変えず、
 * 部品・3D 演出・テーマを許す規則を、依頼が求める値だけに絞る。課題ごとに、変えてよい値のキーの接頭辞を書く。
 *
 * - キーは訳のキーと同じ書き方：`section:<id>.props.heading`、`scene:<ページの id>.motion.rotateSpeed`、
 *   `theme.colors.primary`。部品・演出を丸ごと（削除を含む）許すときは `section:<id>` だけを書く
 * - 接頭辞は「.」の区切りで比べる（`section:a.props.heading` は `section:a.props.headingX` を許さない）
 * - 同じキーの訳（ほかの言語の同じ項目の訳の状態の変化）も許す。ほかの項目の訳は許さない
 * - 構造の規則（pageSections：ページに部品を足す。new_pages_and_nav：新しいページとメニューへの追加）は
 *   rubric.ts が扱う。既存の部品の削除・並べ替え・中身の変更は、ここに書いたときだけ許す
 * - 空の配列は「部品・演出・テーマの中の値は変えない」（構造の規則・訳の規則・質問・失敗の課題）
 *
 * 決め方：依頼の文が求める値だけ（モデルの出力を見て広げない）。課題の判定（assert）のキーはすべて含める
 * （rubric.test.ts が確かめる）。保留の課題の依頼文はプロンプトの調整に使わない。
 */
export const FIELD_SCOPE_VERSION = 'field-scope-2026-12-09.2';
/** 採点の規則 v2 と一緒に使った表の版（FIELD_SCOPES そのまま。v3 の上書き・判定の追加を含めない） */
export const FIELD_SCOPE_V2_VERSION = 'field-scope-2026-12-09.1';

/**
 * 配列に新しい要素を足すだけを許す印（v3。P1-A-003）。`section:<id>.props.items[+]` は、項目を足すことだけを許し、
 * 既存の項目の削除・書き換え・並べ替えは無関係な変更として数える（rubric.ts が要素の id で比べる）
 */
export const APPEND_ONLY = '[+]';

/** v3 で印のついた配列のキー（`[+]` を除いたもの） */
export function appendOnlyKeys(fields: readonly string[]): string[] {
  return fields.filter((f) => f.endsWith(APPEND_ONLY)).map((f) => f.slice(0, -APPEND_ONLY.length));
}

export const FIELD_SCOPES: Record<string, readonly string[]> = {
  // ---- 開発用（set-dev.ts）
  E01: ['scene:pg_prod000001.motion.rotateSpeed'], // 製品だけ半分の速さで回して
  E02: ['scene:pg_prod000001.motion.autoRotate', 'scene:pg_prod000001.motion.rotateSpeed'], // 回転を止めて
  E03: ['scene:pg_home000001.lighting.intensity'], // 照明をもう少し明るく
  E04: [], // 施工事例のページを追加（新しいページとメニューへの追加だけ）
  E05: ['section:sec_feat000001.layout.mobile'], // スマホでは特長を一番上に
  E06: ['section:sec_hero000001.props.heading'], // 見出しを変える
  E07: ['section:sec_hero000001.props.primaryCta.label'], // ボタンの文言（行き先は変えない）
  E08: [], // 製品ページに FAQ を追加（部品の追加だけ）
  E09: ['theme.colors.primary'], // メインの色
  E10: ['section:sec_text000001'], // 「私たちについて」の本文を削除（部品の削除）
  E11: [], // 導入実績を載せて（allow: any）
  E12: [], // いい感じにして（質問）
  E13: ['section:sec_phero00001.props.heading'], // 見出しを変える（ページの名前ではない）
  DE14: [], // 英語版の説明文を短く（訳の規則）
  DE15: ['section:sec_wshero0001.props.primaryCta.label'], // ボタンの文言
  DE16: ['section:sec_gltext0001.props.body'], // 本文を短く
  DE17: ['section:sec_feat000001.props.items[+]'], // 特長の最後に項目を足す（既存の項目は変えない。v3 の印）
  // ---- 保留（set-heldout.ts）
  HE01: [], // 韓国語の見出し（訳の規則）
  HE02: [], // 韓国語のボタンの文言（訳の規則）
  HE03: [], // 英語の見出しを短く（訳の規則）
  HE04: ['scene:pg_prod000001.motion.rotateSpeed'], // 回転を 2 倍の速さに
  HE05: ['section:sec_spec000001.layout.mobile'], // スマホでは仕様の表を一番上に
  HE06: ['section:sec_feat000001.props.items'], // 特長に項目を足す
  HE07: ['scene:pg_home000001.lighting.preset'], // 照明を暖かい色味に
  HE08: ['section:sec_hero000001.props.subheading'], // 説明に未確認の実績を（載せない）
  HE09: [], // FAQ を足す（部品の追加だけ）
  HE10: [], // 日本語版の見出し（訳の規則）
  HE11: ['theme.colors.primary'], // メインの色を深い緑に
  HE12: ['section:sec_glhero0001.props.primaryCta.label'], // 予約ボタンの文言
  HE13: ['section:sec_glfaq00001'], // 展示のページの FAQ を削除
  HE14: [], // make it pop（質問）
  HE15: ['section:sec_hero000001.props.heading'], // 見出しを変える
  HE16: [], // 失敗の差し込み
  // ---- 保留（set-heldout-2.ts、heldout-2026-12-10.1）
  H2E01: [], // 韓国語の訳の項目の説明（訳の規則）
  H2E02: [], // 韓国語の FAQ の答えを短く（訳の規則）
  H2E03: ['section:sec_h2ehero001.props.heading'], // ページの見出し
  H2E04: ['section:sec_h2xextx001.props.heading'], // 選んだ部品の見出し
  H2E05: ['section:sec_h2phero001.props.primaryCta.label'], // ボタンの文言（行き先は変えない）
  H2E06: ['scene:pg_h2pprod001.motion.autoRotate', 'scene:pg_h2pprod001.motion.rotateSpeed'], // 回転を止める
  H2E07: ['scene:pg_h2phome001.lighting.intensity'], // 照明の明るさ
  H2E08: ['section:sec_h2eprc0001.layout.mobile'], // スマホの並び
  H2E09: ['section:sec_h2pfeat001.props.items[+]'], // 特長の最後に項目を足す（v3 の印）
  H2E10: [], // 部品の追加だけ
  H2E11: ['section:sec_h2xnote001'], // 部品の削除
  H2E12: [], // 新しいページとメニューへの追加だけ
  H2E13: ['theme.colors.primary'], // メインの色
  H2E14: [], // 質問
  H2E15: ['section:sec_h2ehero001.props.subheading'], // 未確認の主張（載せない）
  H2E16: [], // 失敗の差し込み
};

/** キーが変えてよい値の中か（接頭辞は「.」の区切りで比べる） */
export function inFieldScope(key: string, fields: readonly string[]): boolean {
  return fields.some((f) => key === f || key.startsWith(`${f}.`));
}

/**
 * v3（rubric-2026-12-09.3）で上書きする変えてよい値（P1-A-003 の 2 回目）。凍結した課題の JSON と v2 の表は変えない。
 * 項目を足す依頼は、配列を丸ごと許していた（既存の項目の削除・書き換えを数えなかった）ので、足すだけを許す印に絞る
 */
export const FIELD_SCOPES_V3: Record<string, readonly string[]> = {
  HE06: ['section:sec_feat000001.props.items[+]'], // 特長に「省エネ」の項目を足す（保留 heldout-2026-12-09.1。退役）
};

/**
 * v3 で課題に足す判定（凍結した課題の assert は変えない。採点の規則の側で足す）。項目を足す依頼で、
 * 既存の項目が残り、中身も順序も変わらないことを、依頼の結果として確かめる
 */
export const ASSERTIONS_V3: Record<string, readonly Assertion[]> = {
  HE06: [{ t: 'itemsAdded', key: 'section:sec_feat000001.props.items', count: 1 }],
};
