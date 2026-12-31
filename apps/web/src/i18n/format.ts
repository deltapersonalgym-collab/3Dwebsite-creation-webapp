import { INTL_LOCALE, type UiLocale } from './locales';

export type Params = Record<string, string | number | null | undefined>;

/**
 * 文言の差し込み。{name} を値に置き換える。数の言い分け（英語の単数・複数）は
 * {count, plural, one {# file} other {# files}} と書く（# は数を言語の書式で出す）。
 */
export function interpolate(
  template: string,
  params: Params | undefined,
  locale: UiLocale,
): string {
  if (!params) return template;
  const nf = new Intl.NumberFormat(INTL_LOCALE[locale]);
  const withPlural = template.replace(
    /\{(\w+), plural, ((?:[=\w]+ \{[^{}]*\}\s*)+)\}/g,
    (_m, name: string, body: string) => {
      const n = Number(params[name] ?? 0);
      const forms = new Map<string, string>();
      for (const m of body.matchAll(/([=\w]+) \{([^{}]*)\}/g)) forms.set(m[1]!, m[2]!);
      const cat = new Intl.PluralRules(INTL_LOCALE[locale]).select(n);
      const form = forms.get(`=${n}`) ?? forms.get(cat) ?? forms.get('other') ?? '';
      return form.replace(/#/g, nf.format(n));
    },
  );
  const text = withPlural.replace(/\{(\w+)\}/g, (m, name: string) => {
    const v = params[name];
    if (v === undefined || v === null) return m;
    return typeof v === 'number' ? nf.format(v) : v;
  });
  return locale === 'ko' ? withParticles(text) : text;
}

const PARTICLE =
  /([가-힣]|\d|[A-Za-z]{1,2})(["'”’)]*(?:\([^()]*\))?)(을\(를\)|이\(가\)|은\(는\)|\(으\)로)/g;

/**
 * Korean particles depend on the sound before them: 버전 5를, but 버전 6을. The texts hold both forms, 을(를), and the
 * right one takes their place where the sound is certain. Quotes and a remark in brackets in between do not count.
 */
export function withParticles(text: string): string {
  return text.replace(PARTICLE, (all, before: string, between: string, both: string) => {
    const sound = lastSound(before);
    if (!sound) return all;
    if (both === '(으)로') return `${before}${between}${sound === 'consonant' ? '으로' : '로'}`;
    return `${before}${between}${sound === 'vowel' ? both.at(2) : both.at(0)}`;
  });
}

/** After ㄹ, (으)로 is the only particle that takes the form for vowels */
function lastSound(before: string): 'vowel' | 'ㄹ' | 'consonant' | null {
  if (/[가-힣]/.test(before)) {
    const final = (before.charCodeAt(0) - 0xac00) % 28;
    return final === 0 ? 'vowel' : final === 8 ? 'ㄹ' : 'consonant';
  }
  // 이, 사, 오, 구 / 일, 칠, 팔 / 영, 삼, 육
  if (/\d/.test(before))
    return /[2459]/.test(before) ? 'vowel' : /[178]/.test(before) ? 'ㄹ' : 'consonant';
  if (/l$/i.test(before)) return 'ㄹ';
  if (/[mn]$/i.test(before)) return 'consonant';
  return /([aiouys]|ee|se)$/i.test(before) ? 'vowel' : null;
}

/** 日時を利用者の言語・組織のタイムゾーンで表示する */
export function formatDateTime(
  value: Date | string | number,
  locale: UiLocale,
  opts: { timeZone?: string; style?: 'short' | 'medium' | 'long'; dateOnly?: boolean } = {},
): string {
  const d = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    dateStyle: opts.style ?? 'medium',
    ...(opts.dateOnly ? {} : { timeStyle: 'short' }),
    timeZone: opts.timeZone ?? 'Asia/Tokyo',
  }).format(d);
}

/** 「3分前」などの相対時刻 */
export function formatRelative(value: Date | string | number, locale: UiLocale, now = Date.now()) {
  const d = value instanceof Date ? value.getTime() : new Date(value).getTime();
  const sec = Math.round((d - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(INTL_LOCALE[locale], { numeric: 'auto' });
  const abs = Math.abs(sec);
  // "今" alone does not read as a time in Japanese
  if (abs < 45) return locale === 'ja' ? 'たった今' : rtf.format(0, 'second');
  if (abs < 45 * 60) return rtf.format(Math.round(sec / 60), 'minute');
  if (abs < 22 * 3600) return rtf.format(Math.round(sec / 3600), 'hour');
  if (abs < 26 * 86400) return rtf.format(Math.round(sec / 86400), 'day');
  return formatDateTime(d, locale, { dateOnly: true });
}

const WAIT: Record<UiLocale, (n: number, unit: 'second' | 'minute' | 'hour') => string> = {
  ja: (n, unit) => `${n}${{ second: '秒', minute: '分', hour: '時間' }[unit]}`,
  en: (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`,
  ko: (n, unit) => `${n}${{ second: '초', minute: '분', hour: '시간' }[unit]}`,
};

/** How long somebody has to wait, never less than that: "45秒", "12 minutes", "24시간" */
export function formatWait(seconds: number, locale: UiLocale): string {
  if (seconds < 100) return WAIT[locale](Math.max(1, Math.ceil(seconds)), 'second');
  if (seconds < 100 * 60) return WAIT[locale](Math.ceil(seconds / 60), 'minute');
  return WAIT[locale](Math.ceil(seconds / 3600), 'hour');
}

export function formatNumber(n: number, locale: UiLocale, opts?: Intl.NumberFormatOptions) {
  return new Intl.NumberFormat(INTL_LOCALE[locale], opts).format(n);
}

/** The size of a file, in the unit that suits it: 48 KB, 2.4 MB, 312 MB */
export function formatBytes(bytes: number, locale: UiLocale) {
  const kb = bytes / 1024;
  const mb = kb / 1024;
  return new Intl.NumberFormat(INTL_LOCALE[locale], {
    style: 'unit',
    unit: mb < 1 ? 'kilobyte' : 'megabyte',
    maximumFractionDigits: mb < 1 || mb >= 10 ? 0 : 1,
  }).format(mb < 1 ? Math.ceil(kb) : mb);
}

/** Space for files as the plans count it, 1,000 MB to the GB: 312 MB, 5 GB, 5.02 GB */
export function formatStorage(mb: number, locale: UiLocale) {
  const gb = mb >= 1000;
  return new Intl.NumberFormat(INTL_LOCALE[locale], {
    style: 'unit',
    unit: gb ? 'gigabyte' : 'megabyte',
    maximumFractionDigits: gb ? 2 : 0,
  }).format(gb ? mb / 1000 : mb);
}

/** The yen sign that `Intl` writes in Japanese is as wide as a kanji and stands apart from its number. */
export const narrowYen = (text: string) => text.replace('\uffe5', '\u00a5');

/** 金額（円）。英語・韓国語の画面でも通貨は契約の通貨（円）のまま */
export function formatYen(n: number, locale: UiLocale) {
  return narrowYen(
    new Intl.NumberFormat(INTL_LOCALE[locale], {
      style: 'currency',
      currency: 'JPY',
      // Korean would write "JP¥"
      currencyDisplay: 'narrowSymbol',
      maximumFractionDigits: n < 10 ? 2 : 0,
    }).format(n),
  );
}
