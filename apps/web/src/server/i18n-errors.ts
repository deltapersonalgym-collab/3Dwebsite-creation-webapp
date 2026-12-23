import type { UiLocale } from '@/i18n/locales';
import { formatDateTime, formatWait, interpolate } from '@/i18n/format';
import { ALL_MESSAGES, messagesFor } from '@/i18n/messages';
import { overLimitText, planNeedText, type OverLimit } from '@/i18n/plan-text';
import { createTranslator } from '@/i18n/t';
import type { FileRefused } from '@/lib/files/refused';
import type { PlanFeatureDetails, PlanLimitDetails } from './billing/entitlements';
import { PLANS, type PlanKey } from './billing/plans';
import { AppError } from './errors';

const NEXT_MONTH: Record<UiLocale, string> = {
  ja: '来月1日',
  en: 'the 1st of next month',
  ko: '다음 달 1일',
};

type ErrorKey = keyof (typeof ALL_MESSAGES)['errors']['ja'];

/**
 * Message of an error about the limits of a plan. The dictionary is the only source, also for the Japanese message of
 * the server. null: not one of these errors.
 *
 * - 402 `plan_limit` and `plan_feature`: what the plan does not allow, then which plan does
 * - 409 `over_plan_limits`: what has to shrink before a change to a lower plan
 * - 409 `plan_change_scheduled`: an addition that the plan after a scheduled change would not allow
 */
export function planErrorText(locale: UiLocale, code: string, details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const t = createTranslator(messagesFor(locale), locale);
  if (code === 'plan_limit') return planNeedText(t, locale, details as PlanLimitDetails);
  if (code === 'plan_feature') return planNeedText(t, locale, details as PlanFeatureDetails);
  if (code === 'over_plan_limits') {
    const { plan, over } = details as { plan: PlanKey; over: OverLimit[] };
    return t('errors.over_plan_limits', {
      plan: PLANS[plan].name,
      items: overLimitText(t, locale, over),
    });
  }
  if (code === 'plan_change_scheduled')
    return t('errors.plan_change_scheduled', {
      plan: PLANS[(details as { plan: PlanKey }).plan].name,
    });
  return null;
}

/** The answer about a file that cannot be used. The dictionary is the only source, as for plans. */
export const fileError = ({ status, code, params }: FileRefused) =>
  new AppError(status, code, interpolate(ALL_MESSAGES.errors.ja[code], params, 'ja'), params);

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
  const plan = planErrorText(locale, code, details);
  if (plan) return plan;
  const dict = ALL_MESSAGES.errors[locale] as Record<ErrorKey, string>;
  const d = details as
    | {
        retryAfterSeconds?: number;
        resetAt?: Date | string | null;
        timeZone?: string;
        max?: number;
        names?: string;
      }
    | undefined;
  const params = {
    code,
    wait: formatWait(d?.retryAfterSeconds ?? 60, locale),
    minutes: Math.ceil((d?.retryAfterSeconds ?? 0) / 60),
    max: d?.max ?? '',
    names: d?.names ?? '',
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
