/**
 * 管理画面の表示言語（利用者ごと）。顧客サイトの言語（site-schema の SITE_LOCALES）とは別に扱う。
 * 保存先：Cookie（vx_ui_locale）と users.ui_locale。登録した画面の言語が最初の設定になり、選び直すと変わる。
 * 本人に送るメールもこの言語で書く。
 */
export const UI_LOCALES = ['ja', 'en', 'ko'] as const;
export type UiLocale = (typeof UI_LOCALES)[number];
export const DEFAULT_UI_LOCALE: UiLocale = 'ja';
export const UI_LOCALE_COOKIE = 'vx_ui_locale';
/** 言語の選択肢に出す名前（どの言語の画面でも、その言語自身の表記で出す） */
export const UI_LOCALE_LABELS: Record<UiLocale, string> = {
  ja: '日本語',
  en: 'English',
  ko: '한국어',
};
/** Intl（日時・数値）に渡す地域付きの言語タグ */
export const INTL_LOCALE: Record<UiLocale, string> = { ja: 'ja-JP', en: 'en-US', ko: 'ko-KR' };

/** For `document.cookie`: the server draws the next page in this language. */
export const uiLocaleCookie = (locale: UiLocale) =>
  `${UI_LOCALE_COOKIE}=${locale}; path=/; max-age=${400 * 24 * 3600}; samesite=lax`;

export function isUiLocale(v: unknown): v is UiLocale {
  return typeof v === 'string' && (UI_LOCALES as readonly string[]).includes(v);
}

/** Accept-Language から対応する言語を選ぶ（q 値の高い順。対応がなければ日本語） */
export function negotiateUiLocale(acceptLanguage: string | null | undefined): UiLocale {
  if (!acceptLanguage) return DEFAULT_UI_LOCALE;
  const ranked = acceptLanguage
    .split(',')
    .map((part, i) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return { tag: tag.toLowerCase(), q: q ? Number(q.slice(2)) || 0 : 1, i };
    })
    .filter((x) => x.tag && x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  for (const { tag } of ranked) {
    const base = tag.split('-')[0];
    if (isUiLocale(base)) return base;
  }
  return DEFAULT_UI_LOCALE;
}
