import { changeLabel, type Change } from '@mirai/site-schema';

/** 依頼した人の管理画面の言語（AI の説明・変更の一覧・注記を出す言語） */
export type ResponseLocale = 'ja' | 'en' | 'ko';

export const asResponseLocale = (v: string | null | undefined): ResponseLocale =>
  v === 'en' || v === 'ko' ? v : 'ja';

const LANG = {
  ja: { ja: '日本語', en: '英語', ko: '韓国語' },
  en: { ja: 'Japanese', en: 'English', ko: 'Korean' },
  ko: { ja: '일본어', en: '영어', ko: '한국어' },
} as const;

/** AI の依頼の結果として利用者に見せる決まった文（モデルの出力ではない部分） */
export const AI_TEXT = {
  draftSummary: {
    ja: (n: number) => `初稿を作成しました（${n}ページ）`,
    en: (n: number) => `Created a first draft (${n} ${n === 1 ? 'page' : 'pages'})`,
    ko: (n: number) => `초안을 만들었습니다(${n}페이지)`,
  },
  claimsRemoved: {
    ja: (list: string) => `確認されていない価格・実績を含む文を除きました（${list}）`,
    en: (list: string) => `Removed sentences with unverified prices or track records (${list})`,
    ko: (list: string) => `확인되지 않은 가격·실적이 포함된 문장을 뺐습니다(${list})`,
  },
  rebased: {
    ja: '生成中に保存された他の編集のあとに適用しました',
    en: 'Applied after other edits that were saved while the AI was working',
    ko: 'AI 작업 중에 저장된 다른 편집 뒤에 적용했습니다',
  },
  noChange: {
    ja: '変更はありませんでした',
    en: 'Nothing changed',
    ko: '변경된 내용이 없습니다',
  },
  noChangeSummary: {
    ja: '変更なし',
    en: 'No changes',
    ko: '변경 없음',
  },
  translationNoChange: {
    ja: '依頼の内容に合う変更はありませんでした（訳は変えていません）',
    en: 'There was nothing to change for this request (the translation is unchanged)',
    ko: '요청에 맞는 변경이 없었습니다(번역은 바꾸지 않았습니다)',
  },
  translationSummary: {
    ja: (lang: string, n: number) => `${LANG.ja[lang as 'ja']}の訳（下書き）を作成：${n}項目`,
    en: (lang: string, n: number) =>
      `Drafted the ${LANG.en[lang as 'ja']} translation: ${n} ${n === 1 ? 'item' : 'items'}`,
    ko: (lang: string, n: number) => `${LANG.ko[lang as 'ja']} 번역(초안)을 만들었습니다: ${n}항목`,
  },
  translationDropped: {
    ja: (n: number) => `${n}項目は訳を作れなかったため、訳のない項目として残しました`,
    en: (n: number) => `${n} items could not be translated and were left untranslated`,
    ko: (n: number) => `${n}항목은 번역하지 못해 미번역으로 남겼습니다`,
  },
  brandPartKept: {
    ja: 'ブランド（色・書体・ロゴ・アイコン）は固定されているため、その部分は変更しませんでした',
    en: 'The brand (colors, typefaces, logo and icon) is locked, so that part was left as it is',
    ko: '브랜드(색상·글꼴·로고·아이콘)가 고정되어 있어 그 부분은 변경하지 않았습니다',
  },
  brandKept: {
    ja: 'このサイトのブランド（色・書体・ロゴ・アイコン）は固定されているため、変更しませんでした。変更するには、管理者が固定を解除してください',
    en: 'Nothing was changed because the brand of this site (colors, typefaces, logo and icon) is locked. An admin can unlock it.',
    ko: '이 사이트의 브랜드(색상·글꼴·로고·아이콘)가 고정되어 있어 변경하지 않았습니다. 변경하려면 관리자가 고정을 해제해 주세요.',
  },
  listSeparator: { ja: '、', en: ', ', ko: ', ' },
} as const;

/** 変更の一覧を依頼した人の言語の説明にする（保存する形：scope と label） */
export function localizedChanges(
  changes: Change[],
  locale: ResponseLocale,
): { scope: Change['scope']; label: string }[] {
  return changes.map((c) => ({
    scope: c.scope,
    label: locale === 'ja' ? c.label : changeLabel(c, locale),
  }));
}
