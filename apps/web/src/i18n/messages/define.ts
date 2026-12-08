/** 文言の木（葉は文字列） */
export type Tree = { [k: string]: string | Tree };
/** 日本語の辞書と同じ形（キーの過不足を型の検査で見つける） */
export type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

/**
 * 1つの名前空間の文言を3言語まとめて定義する。英語・韓国語に足りないキーや余分なキーがあると型の検査で失敗する。
 * 名前空間ごとにファイルを分け、画面ごとに並行して翻訳・確認できるようにする。
 */
export function defineMessages<T extends Tree>(m: { ja: T; en: Shape<T>; ko: Shape<T> }) {
  return m;
}
