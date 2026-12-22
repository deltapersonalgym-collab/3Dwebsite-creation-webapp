import type { UiLocale } from '@/i18n/locales';
import { formatDateTime, interpolate } from '@/i18n/format';

const NEXT_MONTH: Record<UiLocale, string> = {
  ja: '来月1日',
  en: 'the 1st of next month',
  ko: '다음 달 1일',
};
import { ALL_MESSAGES } from '@/i18n/messages';

type ErrorKey = keyof (typeof ALL_MESSAGES)['errors']['ja'];

/**
 * API のエラー文言を利用者の言語にする。日本語はサーバーの詳しい文言のまま。
 * 英語・韓国語は辞書（errors）の文言にし、辞書にないコードは汎用の文言（コード付き）にして日本語を混ぜない。
 */
export function localizeError(
  locale: UiLocale,
  code: string,
  message: string,
  details?: unknown,
): string {
  if (locale === 'ja') return message;
  const dict = ALL_MESSAGES.errors[locale] as Record<ErrorKey, string>;
  const d = details as
    | { retryAfterSeconds?: number; resetAt?: Date | string | null; timeZone?: string }
    | undefined;
  const params = {
    code,
    seconds: d?.retryAfterSeconds ?? '',
    minutes: Math.ceil((d?.retryAfterSeconds ?? 0) / 60),
    // AI の上限が戻る日（D-13）
    date: d?.resetAt
      ? formatDateTime(d.resetAt, locale, {
          dateOnly: true,
          style: 'long',
          timeZone: d.timeZone ?? 'Asia/Tokyo',
        })
      : NEXT_MONTH[locale],
  };
  if (code in dict) return interpolate(dict[code as ErrorKey], params, locale);
  if (code === 'bad_request' || code.startsWith('edit_')) return dict.validation;
  return interpolate(dict.generic, params, locale);
}
