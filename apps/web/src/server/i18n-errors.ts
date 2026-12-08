import type { UiLocale } from '@/i18n/locales';
import { interpolate } from '@/i18n/format';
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
  const params = {
    code,
    seconds: (details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds ?? '',
  };
  if (code in dict) return interpolate(dict[code as ErrorKey], params, locale);
  if (code === 'bad_request' || code.startsWith('edit_')) return dict.validation;
  return interpolate(dict.generic, params, locale);
}
